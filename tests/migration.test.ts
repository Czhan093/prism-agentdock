import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDatabase, SCHEMA_VERSION } from "@/server/db";

/** 按 v1 结构建一份旧数据库 */
function makeV1(dir: string) {
  const d = new DatabaseSync(path.join(dir, "workspace.db"));
  d.exec(`
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE providers (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, base_url TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE agents (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE agent_revisions (agent_id TEXT NOT NULL REFERENCES agents(id), revision INTEGER NOT NULL, config TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (agent_id, revision));
  CREATE TABLE conversations (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), agent_id TEXT NOT NULL REFERENCES agents(id), agent_revision INTEGER NOT NULL, snapshot TEXT NOT NULL, title TEXT NOT NULL, is_open INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, sequence INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL, run_id TEXT, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, UNIQUE (conversation_id, sequence));
  CREATE TABLE runs (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, client_request_id TEXT NOT NULL, status TEXT NOT NULL, purpose TEXT NOT NULL, model TEXT NOT NULL, usage TEXT, error TEXT, manifest TEXT, created_at TEXT NOT NULL, finished_at TEXT, UNIQUE (conversation_id, client_request_id));
  CREATE TABLE handoffs (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, source_conversation_id TEXT NOT NULL, target_conversation_id TEXT NOT NULL, source_message_ids TEXT NOT NULL, task TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE memories (id TEXT PRIMARY KEY, scope TEXT NOT NULL, workspace_id TEXT NOT NULL, agent_id TEXT, content TEXT NOT NULL, source_message_id TEXT, pinned INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE VIRTUAL TABLE memories_fts USING fts5(content, memory_id UNINDEXED, tokenize='trigram');
  `);
  d.exec("PRAGMA user_version = 1");
  const t = "2026-10-24T00:00:00.000Z";
  d.prepare("INSERT INTO providers VALUES ('p1','openai','OpenAI','https://api.openai.com/v1',?)").run(t);
  d.prepare("INSERT INTO workspaces VALUES ('w1','ws',?)").run(t);
  const cfgA = { name: "Marcus", role: "严谨的研究员", rules: "- 区分事实", providerId: "p1", model: "gpt-x", temperature: 0.4, color: "#334155" };
  const cfgA2 = { ...cfgA, rules: "- 区分事实\n- 结论先行" };
  const cfgB = { name: "Zero", role: "", rules: "", providerId: "p1", model: "gpt-x", temperature: null, color: "#10b981" };
  d.prepare("INSERT INTO agents VALUES ('a1',2,?,?,?,0)").run(JSON.stringify(cfgA2), t, t);
  d.prepare("INSERT INTO agent_revisions VALUES ('a1',1,?,?)").run(JSON.stringify(cfgA), t);
  d.prepare("INSERT INTO agent_revisions VALUES ('a1',2,?,?)").run(JSON.stringify(cfgA2), t);
  d.prepare("INSERT INTO agents VALUES ('a2',1,?,?,?,0)").run(JSON.stringify(cfgB), t, t);
  d.prepare("INSERT INTO agent_revisions VALUES ('a2',1,?,?)").run(JSON.stringify(cfgB), t);
  d.prepare("INSERT INTO conversations VALUES ('c1','w1','a1',1,?,'旧会话',1,1,?,?)").run(JSON.stringify(cfgA), t, t);
  d.prepare("INSERT INTO messages VALUES ('m1','c1',1,'user','你好','complete',NULL,'{}',?)").run(t);
  d.close();
  return { cfgA };
}
const ver = (d: DatabaseSync) => (d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;

describe("v1 → v2 迁移", () => {
  it("迁移前备份；保留名称、模型 ID、角色规则、历史与会话快照；不增加版本号", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-mig-"));
    const { cfgA } = makeV1(dir);
    const db = openDatabase(dir);

    const backups = fs.readdirSync(dir).filter((f) => /^workspace\.v1-backup-.*\.db$/.test(f));
    expect(backups).toHaveLength(1);
    const bk = new DatabaseSync(path.join(dir, backups[0]), { readOnly: true });
    expect(ver(bk)).toBe(1);
    expect((bk.prepare("SELECT COUNT(*) n FROM messages").get() as { n: number }).n).toBe(1);
    bk.close();

    expect(ver(db)).toBe(SCHEMA_VERSION);
    const models = db.prepare("SELECT * FROM model_configs").all() as { provider_id: string; model_id: string; params: string }[];
    expect(models).toHaveLength(1); // 两个助手共用同一 (连接, 模型)
    expect(models[0]).toMatchObject({ provider_id: "p1", model_id: "gpt-x" });
    expect(JSON.parse(models[0].params).temperature).toBe("supported"); // 旧版设置过温度

    const a1 = db.prepare("SELECT revision, config FROM agents WHERE id='a1'").get() as { revision: number; config: string };
    const c = JSON.parse(a1.config);
    expect(a1.revision).toBe(2);
    expect(c).toMatchObject({ name: "Marcus", model: "gpt-x", providerId: "p1", role: "严谨的研究员", rules: "- 区分事实\n- 结论先行", temperature: 0.4 });
    expect(c.persona).toBe("严谨的研究员\n\n- 区分事实\n- 结论先行");
    expect(c.modelConfigId).toBeTruthy();
    const persona = db.prepare("SELECT name, text FROM personas WHERE id=?").get(c.personaId) as { name: string; text: string };
    expect({ ...persona }).toEqual({ name: "Marcus 的人格", text: c.persona });
    const rev1 = JSON.parse((db.prepare("SELECT config FROM agent_revisions WHERE agent_id='a1' AND revision=1").get() as { config: string }).config);
    expect(rev1.persona).toBeUndefined(); // 历史版本不改写

    const a2 = JSON.parse((db.prepare("SELECT config FROM agents WHERE id='a2'").get() as { config: string }).config);
    expect(a2.personaId).toBeNull();
    expect(a2.modelConfigId).toBe(c.modelConfigId);

    const conv = db.prepare("SELECT agent_revision, snapshot FROM conversations WHERE id='c1'").get() as { agent_revision: number; snapshot: string };
    expect(conv.agent_revision).toBe(1);
    expect(JSON.parse(conv.snapshot)).toEqual(cfgA);
    expect((db.prepare("SELECT content FROM messages WHERE id='m1'").get() as { content: string }).content).toBe("你好");
    db.close();

    // 再次打开：已是 v2，不再备份或重复迁移
    const again = openDatabase(dir);
    expect(fs.readdirSync(dir).filter((f) => f.includes("backup"))).toHaveLength(1);
    expect((again.prepare("SELECT COUNT(*) n FROM model_configs").get() as { n: number }).n).toBe(1);
    again.close();
  });

  it("新数据库直接创建 v2，不产生备份", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-mig-new-"));
    const db = openDatabase(dir);
    expect(ver(db)).toBe(SCHEMA_VERSION);
    expect(fs.readdirSync(dir).some((f) => f.includes("backup"))).toBe(false);
    db.close();
  });
});

describe("v2 → v3 迁移（聊天草稿表）", () => {
  it("已有 v2 数据库升级前备份，升级后草稿表可用，原数据不变", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-mig3-"));
    makeV1(dir);
    openDatabase(dir).close(); // v1 → 最新
    for (const f of fs.readdirSync(dir)) if (f.includes("backup")) fs.rmSync(path.join(dir, f));
    // 模拟停在 v2 的数据库
    const d = new DatabaseSync(path.join(dir, "workspace.db"));
    d.exec(
      "ALTER TABLE conversations DROP COLUMN team_plan; DROP TABLE group_templates; DROP TABLE mcp_servers; DROP TABLE conversation_participants; ALTER TABLE conversations DROP COLUMN kind; ALTER TABLE conversations DROP COLUMN group_goal; DROP TABLE chat_drafts; DROP TABLE episodes; ALTER TABLE memories DROP COLUMN origin; ALTER TABLE memories DROP COLUMN episode_id; PRAGMA user_version = 2;"
    );
    d.close();
    const db = openDatabase(dir);
    expect(ver(db)).toBe(SCHEMA_VERSION);
    expect(fs.readdirSync(dir).filter((f) => /^workspace\.v2-backup-.*\.db$/.test(f))).toHaveLength(1);
    db.prepare("INSERT INTO chat_drafts(conversation_id,text,memory_ids,rev,updated_at) VALUES('c1','草稿','[]',1,'t')").run();
    expect((db.prepare("SELECT COUNT(*) n FROM messages").get() as { n: number }).n).toBe(1);
    db.close();
  });
});

describe("v3 → v4 迁移（记忆链）", () => {
  it("升级前备份；已有记忆标为手动（user）；摘要链表可用；原数据不变", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-mig4-"));
    makeV1(dir);
    openDatabase(dir).close();
    for (const f of fs.readdirSync(dir)) if (f.includes("backup")) fs.rmSync(path.join(dir, f));
    const d = new DatabaseSync(path.join(dir, "workspace.db"));
    d.exec(
      "ALTER TABLE conversations DROP COLUMN team_plan; DROP TABLE group_templates; DROP TABLE mcp_servers; DROP TABLE conversation_participants; ALTER TABLE conversations DROP COLUMN kind; ALTER TABLE conversations DROP COLUMN group_goal; DROP TABLE episodes; ALTER TABLE memories DROP COLUMN origin; ALTER TABLE memories DROP COLUMN episode_id; PRAGMA user_version = 3;"
    );
    d.prepare("INSERT INTO memories(id,scope,workspace_id,agent_id,content,created_at) VALUES('m-old','workspace','w1',NULL,'旧记忆','t')").run();
    d.close();
    const db = openDatabase(dir);
    expect(ver(db)).toBe(SCHEMA_VERSION);
    expect(fs.readdirSync(dir).filter((f) => /^workspace\.v3-backup-.*.db$/.test(f))).toHaveLength(1);
    expect((db.prepare("SELECT origin FROM memories WHERE id='m-old'").get() as { origin: string }).origin).toBe("user");
    db.prepare("INSERT INTO episodes(id,conversation_id,seq_to,summary,prev_id,model,created_at) VALUES('e1','c1',1,'摘要',NULL,'m','t')").run();
    expect((db.prepare("SELECT COUNT(*) n FROM messages").get() as { n: number }).n).toBe(1);
    db.close();
  });
});

describe("v4 → v5 迁移（协作群聊）", () => {
  it("升级前备份；已有对话标为 direct；成员快照表可用；原数据不变", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-mig5-"));
    makeV1(dir);
    openDatabase(dir).close();
    for (const f of fs.readdirSync(dir)) if (f.includes("backup")) fs.rmSync(path.join(dir, f));
    const d = new DatabaseSync(path.join(dir, "workspace.db"));
    d.exec("ALTER TABLE conversations DROP COLUMN team_plan; DROP TABLE group_templates; DROP TABLE mcp_servers; DROP TABLE conversation_participants; ALTER TABLE conversations DROP COLUMN kind; ALTER TABLE conversations DROP COLUMN group_goal; PRAGMA user_version = 4;");
    d.close();
    const db = openDatabase(dir);
    expect(ver(db)).toBe(SCHEMA_VERSION);
    expect(fs.readdirSync(dir).filter((f) => /^workspace\.v4-backup-.*\.db$/.test(f))).toHaveLength(1);
    const c = db.prepare("SELECT kind, group_goal FROM conversations WHERE id='c1'").get() as { kind: string; group_goal: string };
    expect(c.kind).toBe("direct");
    expect(c.group_goal).toBe("");
    db.prepare("INSERT INTO conversation_participants(conversation_id,agent_id,agent_revision,snapshot,position) VALUES('c1','a1',1,'{}',0)").run();
    expect((db.prepare("SELECT COUNT(*) n FROM messages").get() as { n: number }).n).toBe(1);
    db.close();
  });
});

it("backs up v6 before adding optional plans and leaves old chats and templates intact", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-mig7-"));
  makeV1(dir);
  const old = openDatabase(dir);
  old.exec(`ALTER TABLE conversations DROP COLUMN team_plan;
    ALTER TABLE group_templates DROP COLUMN plan_steps;
    INSERT INTO group_templates VALUES('g','Team','Goal','[]','t','t');
    PRAGMA user_version = 6;`);
  old.close();
  const db = openDatabase(dir);
  expect(ver(db)).toBe(7);
  expect(db.prepare("SELECT name, plan_steps FROM group_templates").get()).toMatchObject({ name: "Team", plan_steps: null });
  expect(db.prepare("SELECT team_plan FROM conversations").get()).toMatchObject({ team_plan: null });
  db.close();
  const file = fs.readdirSync(dir).find(f => f.startsWith("workspace.v6-backup-"))!;
  const backup = new DatabaseSync(path.join(dir, file), { readOnly: true });
  expect(ver(backup)).toBe(6);
  expect(backup.prepare("SELECT name FROM group_templates").get()?.name).toBe("Team");
  expect(backup.prepare("SELECT COUNT(*) n FROM messages").get()?.n).toBe(1);
  backup.close();
});

describe("v5 → v6 迁移（小组模板与 MCP 插件表）", () => {
  it("升级前备份；新增 group_templates 与 mcp_servers 表；原数据不变", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-mig6-"));
    makeV1(dir);
    openDatabase(dir).close();
    for (const f of fs.readdirSync(dir)) if (f.includes("backup")) fs.rmSync(path.join(dir, f));
    const d = new DatabaseSync(path.join(dir, "workspace.db"));
    d.exec("ALTER TABLE conversations DROP COLUMN team_plan; DROP TABLE group_templates; DROP TABLE mcp_servers; PRAGMA user_version = 5;");
    d.close();
    const db = openDatabase(dir);
    expect(ver(db)).toBe(SCHEMA_VERSION);
    expect(fs.readdirSync(dir).filter((f) => /^workspace\.v5-backup-.*\.db$/.test(f))).toHaveLength(1);
    db.prepare("INSERT INTO group_templates(id,name,goal,agent_ids,created_at,updated_at) VALUES('gt1','产品组','做方案','[]','t','t')").run();
    db.prepare("INSERT INTO mcp_servers(id,name,transport,url,command,args,enabled,tools,created_at,updated_at) VALUES('m1','本地MCP','http','http://127.0.0.1:9999/mcp','','[]',1,'[]','t','t')").run();
    expect((db.prepare("SELECT COUNT(*) n FROM messages").get() as { n: number }).n).toBe(1);
    db.close();
  });
});
