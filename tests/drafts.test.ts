import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Memory, Message } from "@/core/types";

let repo: typeof import("@/server/repo");
let parseAgent: typeof import("@/server/validate").parseAgent;
let store: typeof import("@/lib/store");

beforeAll(async () => {
  process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-drafts-"));
  repo = await import("@/server/repo");
  parseAgent = (await import("@/server/validate")).parseAgent;
  store = await import("@/lib/store");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  store.setDraftPersistence(false);
});

function setup() {
  const p = repo.createProvider({ kind: "mock", name: "D", baseUrl: "mock://local" });
  const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
  const a = repo.saveAgent(null, parseAgent({ name: "研究员", modelConfigId: m.id, persona: "x" }));
  const b = repo.saveAgent(null, parseAgent({ name: "顾问", modelConfigId: m.id, persona: "y" }));
  return { a, b, ca: repo.createConversation(a.id, "A"), cb: repo.createConversation(b.id, "B") };
}

describe("聊天草稿持久化（服务端）", () => {
  it("按会话保存；旧版本晚到不覆盖新内容；空草稿不再返回", () => {
    const { ca, cb } = setup();
    expect(repo.putDraft(ca.id, { text: "新内容", memoryIds: [], rev: 200 }).saved).toBe(true);
    expect(repo.putDraft(ca.id, { text: "旧内容", memoryIds: [], rev: 100 }).saved).toBe(false);
    repo.putDraft(cb.id, { text: "B 的草稿", memoryIds: [], rev: 1 });
    let all = repo.listDrafts();
    expect(all[ca.id].text).toBe("新内容");
    expect(all[cb.id].text).toBe("B 的草稿");
    repo.putDraft(ca.id, { text: "", memoryIds: [], rev: 300 });
    expect(repo.putDraft(ca.id, { text: "更早的请求", memoryIds: [], rev: 250 }).saved).toBe(false);
    all = repo.listDrafts();
    expect(all[ca.id]).toBeUndefined();
  });

  it("恢复记忆选择时重新校验：已删除和其他助手的私有记忆被丢弃", () => {
    const { a, b, ca } = setup();
    const ws = repo.defaultWorkspaceId();
    const own = repo.createMemory({ scope: "agent", workspaceId: ws, agentId: a.id, content: "研究员私有" });
    const shared = repo.createMemory({ scope: "workspace", workspaceId: ws, agentId: null, content: "共享" });
    const others = repo.createMemory({ scope: "agent", workspaceId: ws, agentId: b.id, content: "顾问私有" });
    const gone = repo.createMemory({ scope: "agent", workspaceId: ws, agentId: a.id, content: "将被删除" });
    repo.putDraft(ca.id, { text: "带记忆", memoryIds: [own, others, gone, shared, "不存在"], rev: 10 });
    repo.deleteMemory(gone);
    const d = repo.listDrafts()[ca.id];
    expect(d.memories.map((m) => m.id)).toEqual([own, shared]);
  });

  it("删除会话时一并删除其草稿", () => {
    const { ca } = setup();
    repo.putDraft(ca.id, { text: "将随会话删除", memoryIds: [], rev: 1 });
    repo.deleteConversation(ca.id);
    expect(repo.listDrafts()[ca.id]).toBeUndefined();
  });
});

describe("聊天草稿持久化（客户端）", () => {
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  const mem = (id: string): Memory => ({ id, scope: "agent", workspaceId: "w", agentId: "a", content: id, sourceMessageId: null, pinned: false, createdAt: "" });

  it("输入后防抖保存文字和记忆 ID；发送后只清理提交版本，等待期间的新输入以更新版本保存", async () => {
    vi.useFakeTimers();
    store.setDraftPersistence(true);
    const puts: { id: string; body: { text: string; memoryIds: string[]; rev: number } }[] = [];
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push({ id: String(url).split("/").pop()!, body: JSON.parse(String(init.body)) });
        return Promise.resolve(json({ saved: true }));
      }
      return new Promise<Response>((r) => (release = r));
    }));
    const { useStore, DRAFT_SAVE_MS } = store;
    useStore.setState({ drafts: {}, running: {}, errors: {}, messages: {} });
    useStore.getState().setDraft("c1", { text: "第一条", memories: [mem("m1")] });
    await vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS + 10);
    expect(puts.at(-1)).toMatchObject({ id: "c1", body: { text: "第一条", memoryIds: ["m1"] } });

    const p = useStore.getState().send("c1", "第一条", ["m1"]);
    useStore.getState().setDraft("c1", { text: "等待确认时写的" });
    await vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS + 10);
    const last = puts.at(-1)!;
    expect(last.body.text).toBe("等待确认时写的");
    expect(last.body.rev).toBeGreaterThan(puts[0].body.rev);

    const enc = new TextEncoder();
    const um: Message = { id: "u", conversationId: "c1", sequence: 1, role: "user", content: "第一条", status: "complete", runId: null, meta: {}, createdAt: "" };
    const am: Message = { ...um, id: "a", sequence: 2, role: "assistant", content: "", status: "streaming", runId: "r" };
    release(new Response(new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(JSON.stringify({ type: "start", runId: "r", userMessage: um, assistantMessage: am }) + "\n"));
        c.enqueue(enc.encode(JSON.stringify({ type: "done", runId: "r", message: { ...am, status: "complete" } }) + "\n"));
        c.close();
      },
    })));
    await p;
    await vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS + 10);
    expect(useStore.getState().drafts.c1?.text).toBe("等待确认时写的");
    expect(puts.at(-1)!.body.text).toBe("等待确认时写的");
  });

  it("启动时从本地数据库恢复草稿（不依赖当前端口的浏览器存储）", async () => {
    store.setDraftPersistence(true);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/api/bootstrap"))
        return json({ onboarded: true, onboardingDraft: null, workspaceId: "w", providers: [], models: [], personas: [], personaTemplates: [], agents: [], conversations: [], presets: {} });
      if (String(url).endsWith("/api/drafts")) return json({ c9: { text: "刷新前的草稿", memories: [mem("m9")], rev: 5 } });
      return json({});
    }));
    store.useStore.setState({ drafts: {} });
    await store.useStore.getState().load();
    expect(store.useStore.getState().drafts.c9).toEqual({ text: "刷新前的草稿", memories: [mem("m9")] });
  });
});
