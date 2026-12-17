import "server-only";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { migrateV2 } from "./migrations";

export const SCHEMA_VERSION = 7;

const MIGRATIONS: Record<number, string | ((db: DatabaseSync) => void)> = {
  1: `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE providers (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, base_url TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE agents (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, config TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE agent_revisions (
    agent_id TEXT NOT NULL REFERENCES agents(id), revision INTEGER NOT NULL, config TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (agent_id, revision)
  );
  CREATE TABLE conversations (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), agent_id TEXT NOT NULL REFERENCES agents(id),
    agent_revision INTEGER NOT NULL, snapshot TEXT NOT NULL, title TEXT NOT NULL,
    is_open INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE messages (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL,
    run_id TEXT, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL,
    UNIQUE (conversation_id, sequence)
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    client_request_id TEXT NOT NULL, status TEXT NOT NULL, purpose TEXT NOT NULL, model TEXT NOT NULL,
    usage TEXT, error TEXT, manifest TEXT, created_at TEXT NOT NULL, finished_at TEXT,
    UNIQUE (conversation_id, client_request_id)
  );
  CREATE TABLE handoffs (
    id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE,
    source_conversation_id TEXT NOT NULL, target_conversation_id TEXT NOT NULL,
    source_message_ids TEXT NOT NULL, task TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE memories (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL CHECK (scope IN ('agent','workspace')),
    workspace_id TEXT NOT NULL, agent_id TEXT, content TEXT NOT NULL, source_message_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE VIRTUAL TABLE memories_fts USING fts5(content, memory_id UNINDEXED, tokenize='trigram');
  `,
  2: migrateV2,
  // v3：按会话保存未发送的聊天草稿（文字 + 所选记忆 ID），跨刷新与桌面重启恢复；rev 防止乱序覆盖
  3: `
  CREATE TABLE chat_drafts (
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    text TEXT NOT NULL, memory_ids TEXT NOT NULL DEFAULT '[]', rev INTEGER NOT NULL, updated_at TEXT NOT NULL
  );
  `,
  // v4：记忆链。episodes 为摘要链（每段覆盖到 seq_to，指向上一段）；memories 增加来源与所属摘要
  4: `
  CREATE TABLE episodes (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq_to INTEGER NOT NULL, summary TEXT NOT NULL, prev_id TEXT, model TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX episodes_conv ON episodes(conversation_id, seq_to);
  ALTER TABLE memories ADD COLUMN origin TEXT NOT NULL DEFAULT 'user';
  ALTER TABLE memories ADD COLUMN episode_id TEXT;
  `,
  // v5：协作群聊。conversations 增加 kind 与 group_goal；conversation_participants 记录每位成员的独立配置快照与发言顺序
  5: `
  ALTER TABLE conversations ADD COLUMN kind TEXT NOT NULL DEFAULT 'direct';
  ALTER TABLE conversations ADD COLUMN group_goal TEXT NOT NULL DEFAULT '';
  CREATE TABLE conversation_participants (
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id),
    agent_revision INTEGER NOT NULL,
    snapshot TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (conversation_id, agent_id)
  );
  CREATE INDEX conv_participants_order ON conversation_participants(conversation_id, position);
  `,
  // v6：常用协作小组模板 + MCP 扩展插件配置（不含任何明文密钥）
  6: `
  CREATE TABLE group_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    goal TEXT NOT NULL DEFAULT '',
    agent_ids TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    transport TEXT NOT NULL CHECK (transport IN ('http','stdio')),
    url TEXT NOT NULL DEFAULT '',
    command TEXT NOT NULL DEFAULT '',
    args TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 1,
    tools TEXT NOT NULL DEFAULT '[]',
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  7: `
  ALTER TABLE conversations ADD COLUMN team_plan TEXT;
  ALTER TABLE group_templates ADD COLUMN plan_steps TEXT;
  `,
};

/** 数据目录（与数据库同一位置） */
export function dataDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.AW_DATA_DIR || path.join(process.cwd(), "data"));
}
function open(): DatabaseSync {
  return openDatabase(dataDir());
}

/** 打开数据目录中的数据库并执行迁移。已有数据升级前先做一致性备份（VACUUM INTO，含 WAL 内容）。 */
export function openDatabase(dir: string): DatabaseSync {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "workspace.db"));
  // secure_delete：删除或改写的内容所占的空间立即清零，不把旧文字留在数据库文件的空闲页里
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;");
  const current = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (current >= 1 && current < SCHEMA_VERSION) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = path.join(dir, `workspace.v${current}-backup-${stamp}.db`);
    db.prepare("VACUUM INTO ?").run(backup);
  }
  for (let v = current + 1; v <= SCHEMA_VERSION; v++) {
    db.exec("BEGIN");
    try {
      const m = MIGRATIONS[v];
      if (typeof m === "string") db.exec(m);
      else m(db);
      db.exec(`PRAGMA user_version = ${v}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  try {
    // 记忆的全文索引同样在删除时清掉词条
    db.exec("INSERT INTO memories_fts(memories_fts, rank) VALUES('secure-delete', 1)");
  } catch {
    // 较旧的 SQLite 不支持这个选项时保持原样
  }
  try {
    // 开启清零之前删除的内容可能还留在空闲页里：每个数据库整理一次（重写文件，丢弃空闲页）
    const scrubbed = db.prepare("SELECT value FROM settings WHERE key='scrubbedFreePages'").get();
    if (!scrubbed) {
      db.exec("VACUUM");
      db.prepare("INSERT INTO settings(key,value) VALUES('scrubbedFreePages','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
    }
  } catch {
    // 清理失败不影响使用；下次打开再试
  }
  // 服务重启：遗留的活动执行标记为中断，保留已获得内容，不自动重试
  db.exec(`UPDATE runs SET status='interrupted', finished_at=datetime('now') WHERE status IN ('running','queued');
           UPDATE messages SET status='interrupted' WHERE status='streaming';`);
  return db;
}

const g = globalThis as unknown as { __awDb?: DatabaseSync };
export function db(): DatabaseSync {
  if (!g.__awDb) g.__awDb = open();
  return g.__awDb;
}
/** 关闭当前数据库连接（恢复备份时替换文件前使用）；下次调用 db() 会重新打开并执行迁移 */
export function closeDb() {
  if (g.__awDb) {
    g.__awDb.close();
    g.__awDb = undefined;
  }
}

export function tx<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    d.exec("COMMIT");
    return r;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

/**
 * 用户删除或改写内容之后调用：把 WAL 写回并截断。
 * 数据库文件里的旧内容已由 secure_delete 清零，但改动之前的页面副本还在 WAL 里，截断后才真正不在磁盘上的数据文件中。
 */
export function scrubWal() {
  try {
    db().exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {
    // 有读取正在进行时可能暂时做不了；之后的自动检查点会覆盖
  }
}

export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();
