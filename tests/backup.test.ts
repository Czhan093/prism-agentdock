import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

let repo: typeof import("@/server/repo");
let backup: typeof import("@/server/backup");
let secrets: typeof import("@/server/secrets");
let dir: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-backup-"));
  process.env.AW_DATA_DIR = dir;
  repo = await import("@/server/repo");
  backup = await import("@/server/backup");
  secrets = await import("@/server/secrets");
});

function seed(title: string) {
  const p = repo.createProvider({ kind: "openai", name: "OA", baseUrl: "https://api.openai.com/v1" });
  secrets.setSecret(p.id, "sk-secret-should-not-be-backed-up");
  const m = repo.createModel({ providerId: p.id, modelId: "gpt-x" }).model;
  const a = repo.saveAgent(null, { name: "研究员", persona: "x", personaId: null, modelConfigId: m.id, providerId: p.id, model: "gpt-x", temperature: null, color: "#111111" });
  const c = repo.createConversation(a.id, title);
  repo.insertMessage({ conversationId: c.id, role: "user", content: `${title} 的消息`, status: "complete", runId: null, meta: {} });
  return c;
}

describe("数据备份与恢复", () => {
  it("手动备份 → 继续使用 → 恢复：数据回到备份时的状态，并自动保留“恢复前”备份", () => {
    const c1 = seed("备份前的对话");
    const b = backup.createBackup();
    expect(b.valid).toBe(true);
    expect(b.conversations).toBe(1);
    const c2 = seed("备份后新建的对话");
    expect(repo.listConversations().length).toBe(2);

    const r = backup.restoreBackup(b.name);
    const titles = repo.listConversations().map((c) => c.title);
    expect(titles).toEqual(["备份前的对话"]);
    expect(repo.listMessages(c1.id)[0].content).toBe("备份前的对话 的消息");
    expect(repo.getConversation(c2.id)).toBeNull();
    const safety = backup.listBackups().find((x) => x.name === r.safetyBackup)!;
    expect(safety.kind).toBe("pre-restore");
    expect(safety.conversations).toBe(2); // 恢复前的完整数据仍可找回
  });

  it("备份文件中不包含 API 密钥", () => {
    const b = backup.createBackup();
    const bytes = fs.readFileSync(backup.backupFilePath(b.name));
    expect(bytes.includes(Buffer.from("sk-secret-should-not-be-backed-up"))).toBe(false);
  });

  it("导入：合格文件保存为“导入”备份；损坏或非本应用文件被拒绝，不留下文件", () => {
    const b = backup.createBackup();
    const good = backup.importBackup(new Uint8Array(fs.readFileSync(backup.backupFilePath(b.name))));
    expect(good.kind).toBe("imported");
    expect(good.valid).toBe(true);

    const before = fs.readdirSync(path.join(dir, "backups")).length;
    expect(() => backup.importBackup(new Uint8Array(4096).fill(7))).toThrow(/无法导入/);
    const other = path.join(os.tmpdir(), `other-${Date.now()}.db`);
    const d = new DatabaseSync(other);
    d.exec("CREATE TABLE notes(x TEXT); INSERT INTO notes VALUES ('hello');");
    d.close();
    expect(() => backup.importBackup(new Uint8Array(fs.readFileSync(other)))).toThrow(/不是 Prism AgentDock/);
    expect(fs.readdirSync(path.join(dir, "backups")).length).toBe(before);
  });

  it("有回答正在生成时拒绝恢复", () => {
    const c = seed("生成中");
    const b = backup.createBackup();
    repo.createRun({ conversationId: c.id, clientRequestId: "r-busy", model: "gpt-x", purpose: "chat", manifest: [] });
    expect(() => backup.restoreBackup(b.name)).toThrow(/正在生成/);
  });

  it("只接受备份目录中的纯文件名", () => {
    expect(() => backup.backupFilePath("../workspace.db")).toThrow();
    expect(() => backup.backupFilePath("workspace.db")).toThrow();
    expect(() => backup.restoreBackup("..\\..\\x.db")).toThrow();
  });
});
