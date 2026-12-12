import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closeDb, dataDir, db, SCHEMA_VERSION } from "./db";
import { hasOrganizing } from "./memory-chain";

/**
 * 数据备份与恢复。
 * - 备份是一份完整的 SQLite 数据库（VACUUM INTO，包含 WAL 中尚未写回的内容）。API 密钥只在内存中，因此不会进入备份。
 * - 手动备份与导入的文件放在 <数据目录>/backups；升级前的自动备份（workspace.vN-backup-*.db）也一并列出。
 * - 恢复前自动把当前数据另存为“恢复前”备份；恢复失败时把原文件放回。
 */
export interface BackupInfo {
  name: string;
  kind: "manual" | "imported" | "pre-restore" | "pre-upgrade";
  size: number;
  createdAt: string;
  version: number | null;
  conversations: number | null;
  messages: number | null;
  assistants: number | null;
  valid: boolean;
  problem?: string;
}

const NAME_RE = /^[\w.-]+\.db$/;
const backupsDir = () => {
  const d = path.join(dataDir(), "backups");
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").replace("Z", "");

function kindOf(name: string): BackupInfo["kind"] {
  if (name.startsWith("imported-")) return "imported";
  if (name.startsWith("pre-restore-")) return "pre-restore";
  if (/^workspace\.v\d+-backup-/.test(name)) return "pre-upgrade";
  return "manual";
}

/** 解析备份文件位置：只接受纯文件名，且必须位于备份目录（或数据目录中的升级前备份） */
function resolveBackup(name: string): string {
  if (!NAME_RE.test(name) || name === "workspace.db") throw new Error("备份文件名无效");
  const inBackups = path.join(backupsDir(), name);
  if (fs.existsSync(inBackups)) return inBackups;
  const inData = path.join(dataDir(), name);
  if (kindOf(name) === "pre-upgrade" && fs.existsSync(inData)) return inData;
  throw new Error("找不到这个备份");
}

/** 检查一个文件是否为可恢复的 Prism AgentDock 数据库，并统计内容 */
export function inspectBackup(file: string): Pick<BackupInfo, "version" | "conversations" | "messages" | "assistants" | "valid" | "problem"> {
  let d: DatabaseSync | null = null;
  try {
    d = new DatabaseSync(file, { readOnly: true });
    const ok = (d.prepare("PRAGMA integrity_check").get() as Record<string, string>)?.integrity_check;
    if (ok !== "ok") return { version: null, conversations: null, messages: null, assistants: null, valid: false, problem: "文件已损坏" };
    const version = (d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    const tables = new Set((d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name));
    if (!["conversations", "messages", "agents", "providers"].every((t) => tables.has(t)))
      return { version, conversations: null, messages: null, assistants: null, valid: false, problem: "不是 Prism AgentDock 的数据文件" };
    if (version < 1 || version > SCHEMA_VERSION)
      return { version, conversations: null, messages: null, assistants: null, valid: false, problem: `数据版本 v${version} 不受支持（当前程序支持到 v${SCHEMA_VERSION}）` };
    const n = (sql: string) => Number((d!.prepare(sql).get() as { n: number }).n);
    return {
      version,
      conversations: n("SELECT COUNT(*) AS n FROM conversations"),
      messages: n("SELECT COUNT(*) AS n FROM messages"),
      assistants: n("SELECT COUNT(*) AS n FROM agents WHERE deleted=0"),
      valid: true,
    };
  } catch {
    return { version: null, conversations: null, messages: null, assistants: null, valid: false, problem: "无法读取：不是有效的数据库文件" };
  } finally {
    d?.close();
  }
}

function infoOf(file: string): BackupInfo {
  const st = fs.statSync(file);
  const name = path.basename(file);
  return { name, kind: kindOf(name), size: st.size, createdAt: st.mtime.toISOString(), ...inspectBackup(file) };
}

export function listBackups(): BackupInfo[] {
  const files = [
    ...fs.readdirSync(backupsDir()).filter((f) => NAME_RE.test(f)).map((f) => path.join(backupsDir(), f)),
    ...fs.readdirSync(dataDir()).filter((f) => kindOf(f) === "pre-upgrade").map((f) => path.join(dataDir(), f)),
  ];
  return files.map(infoOf).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createBackup(prefix = "backup"): BackupInfo {
  const file = path.join(backupsDir(), `${prefix}-${stamp()}.db`);
  db().prepare("VACUUM INTO ?").run(file);
  return infoOf(file);
}

export function backupFilePath(name: string): string {
  return resolveBackup(name);
}

/** 导入外部备份文件：先写入临时文件并检查，合格后才保留 */
export function importBackup(bytes: Uint8Array): BackupInfo {
  if (bytes.length < 512) throw new Error("文件太小，不是有效的数据文件");
  const tmp = path.join(backupsDir(), `.import-${stamp()}.tmp`);
  fs.writeFileSync(tmp, bytes);
  const check = inspectBackup(tmp);
  if (!check.valid) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`无法导入：${check.problem}`);
  }
  const file = path.join(backupsDir(), `imported-${stamp()}.db`);
  fs.renameSync(tmp, file);
  return infoOf(file);
}

export function deleteBackup(name: string) {
  const file = resolveBackup(name);
  fs.rmSync(file);
}

/**
 * 用备份替换当前数据。
 * 正在生成回答时拒绝；先保存“恢复前”备份；替换失败时放回原文件。重新打开时按正常流程迁移（较旧的备份会先升级）。
 */
export function restoreBackup(name: string): { safetyBackup: string } {
  const src = resolveBackup(name);
  const check = inspectBackup(src);
  if (!check.valid) throw new Error(`不能恢复：${check.problem}`);
  const running = Number((db().prepare("SELECT COUNT(*) AS n FROM runs WHERE status='running'").get() as { n: number }).n);
  if (running > 0) throw new Error("有回答正在生成，请等待完成或停止后再恢复");
  if (hasOrganizing()) throw new Error("正在后台整理长期记忆，请稍候片刻再恢复");

  const safety = createBackup("pre-restore");
  const target = path.join(dataDir(), "workspace.db");
  const keep = path.join(dataDir(), `.restore-old-${stamp()}.db`);
  closeDb();
  try {
    for (const ext of ["-wal", "-shm"]) fs.rmSync(target + ext, { force: true });
    fs.renameSync(target, keep);
    fs.copyFileSync(src, target);
    db(); // 重新打开：校验并执行必要的迁移
    fs.rmSync(keep, { force: true });
  } catch (e) {
    closeDb();
    fs.rmSync(target, { force: true });
    if (fs.existsSync(keep)) fs.renameSync(keep, target);
    db();
    throw new Error(`恢复失败，已保留原数据：${e instanceof Error ? e.message : String(e)}`);
  }
  return { safetyBackup: safety.name };
}
