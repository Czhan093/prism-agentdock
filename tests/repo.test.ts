import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Repo = typeof import("@/server/repo");
let repo: Repo;

beforeAll(async () => {
  process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-test-"));
  repo = await import("@/server/repo");
});

function setup() {
  const p = repo.createProvider({ kind: "mock", name: "mock", baseUrl: "mock://local" });
  const base = { persona: "", personaId: null, modelConfigId: null, providerId: p.id, model: "mock-1", temperature: null, color: "#111111" };
  const a = repo.saveAgent(null, { ...base, name: "A" });
  const b = repo.saveAgent(null, { ...base, name: "B" });
  return { a, b, ca: repo.createConversation(a.id, "A tab"), cb: repo.createConversation(b.id, "B tab") };
}

describe("handoff", () => {
  it("同一幂等键只投递一次，快照不随源消息变化", () => {
    const { ca, cb } = setup();
    const src = repo.insertMessage({ conversationId: ca.id, role: "assistant", content: "结论 v1", status: "complete", runId: null, meta: {} });
    const input = { idempotencyKey: "k1", sourceConversationId: ca.id, targetConversationId: cb.id, sourceMessageIds: [src.id], task: "t", content: "结论 v1" };
    const r1 = repo.deliverHandoff(input);
    const r2 = repo.deliverHandoff(input);
    expect(r2.duplicate).toBe(true);
    expect(r2.handoffId).toBe(r1.handoffId);
    expect(repo.listMessages(cb.id).filter((m) => m.role === "handoff")).toHaveLength(1);
    repo.updateMessage(src.id, { content: "结论 v2" });
    expect(repo.getMessage(r1.messageId)!.content).toBe("结论 v1");
  });

  it("不能交接给自己", () => {
    const { ca } = setup();
    expect(() => repo.deliverHandoff({ idempotencyKey: "k2", sourceConversationId: ca.id, targetConversationId: ca.id, sourceMessageIds: [], task: "", content: "x" })).toThrow();
  });
});

describe("agent revisions", () => {
  it("编辑 Agent 不改变已有会话快照，显式应用后才更新", () => {
    const { a, ca } = setup();
    repo.saveAgent(a.id, { ...repo.agentConfigOf(a), name: "A2" });
    expect(repo.getConversation(ca.id)!.snapshot.name).toBe("A");
    repo.updateConversation(ca.id, { applyLatestAgent: true });
    const c = repo.getConversation(ca.id)!;
    expect(c.snapshot.name).toBe("A2");
    expect(c.agentRevision).toBe(2);
  });
});

describe("memory scope", () => {
  it("Agent 记忆不被其他 Agent 检索，共享记忆可见；中文短词可搜", () => {
    const { a, b } = setup();
    const ws = repo.defaultWorkspaceId();
    repo.createMemory({ scope: "agent", workspaceId: ws, agentId: a.id, content: "用户偏好简洁回答" });
    repo.createMemory({ scope: "workspace", workspaceId: ws, agentId: null, content: "项目使用 Unity 开发" });
    expect(repo.searchMemories(ws, a.id, "简洁").map((m) => m.content)).toEqual(["用户偏好简洁回答"]);
    expect(repo.searchMemories(ws, b.id, "简洁")).toHaveLength(0);
    expect(repo.searchMemories(ws, b.id, "Unity")).toHaveLength(1);
    expect(repo.searchMemories(ws, a.id, "偏好简洁")).toHaveLength(1);
    const otherIds = repo.searchMemories(ws, a.id, "").map((m) => m.id);
    expect(repo.getMemoriesByIds(otherIds, ws, b.id).every((m) => m.scope === "workspace")).toBe(true);
  });

  it("删除记忆后不可再检索", () => {
    const { a } = setup();
    const ws = repo.defaultWorkspaceId();
    const id = repo.createMemory({ scope: "agent", workspaceId: ws, agentId: a.id, content: "临时信息甲乙丙" });
    repo.deleteMemory(id);
    expect(repo.searchMemories(ws, a.id, "甲乙丙")).toHaveLength(0);
    expect(repo.getMemoriesByIds([id], ws, a.id)).toHaveLength(0);
  });
});

describe("handoff 新建目标的幂等 (R5)", () => {
  const count = () => repo.listConversations().length;
  it("重试返回原目标，不重复建 Tab", () => {
    const { ca, b } = setup();
    const before = count();
    const input = { idempotencyKey: "nt-1", sourceConversationId: ca.id, newTab: { agentId: b.id, title: "新" }, sourceMessageIds: [], task: "", content: "资料" };
    const r1 = repo.deliverHandoff(input);
    const r2 = repo.deliverHandoff(input);
    expect(r2.duplicate).toBe(true);
    expect(r2.targetConversationId).toBe(r1.targetConversationId);
    expect(count()).toBe(before + 1);
    expect(repo.listMessages(r1.targetConversationId).filter((m) => m.role === "handoff")).toHaveLength(1);
  });
  it("校验失败不留空会话", () => {
    const { ca, b } = setup();
    const before = count();
    expect(() => repo.deliverHandoff({ idempotencyKey: "nt-2", sourceConversationId: ca.id, newTab: { agentId: b.id }, sourceMessageIds: [], task: "", content: "  " })).toThrow();
    expect(() => repo.deliverHandoff({ idempotencyKey: "nt-3", sourceConversationId: "missing", newTab: { agentId: b.id }, sourceMessageIds: [], task: "", content: "x" })).toThrow();
    expect(() => repo.deliverHandoff({ idempotencyKey: "nt-4", sourceConversationId: ca.id, newTab: { agentId: "missing" }, sourceMessageIds: [], task: "", content: "x" })).toThrow();
    expect(count()).toBe(before);
  });
});
