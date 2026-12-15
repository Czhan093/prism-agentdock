import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/core/types";
import { POLL_MS, useStore } from "@/lib/store";

const m = (id: string, seq: number, role: Message["role"], status: Message["status"], content = ""): Message => ({
  id, conversationId: "c1", sequence: seq, role, content, status, runId: role === "assistant" ? "run-1" : null, meta: {}, createdAt: "",
});
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

beforeEach(() => useStore.setState({ messages: {}, running: {}, errors: {}, drafts: {} }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("刷新后恢复运行状态 (R1)", () => {
  it("恢复 runId、可停止、轮询收敛到最终内容且不重复", async () => {
    vi.useFakeTimers();
    let n = 0;
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("/cancel")) return json({ cancelled: true });
      n++;
      const a = n < 3 ? m("a1", 2, "assistant", "streaming", "部分".repeat(n)) : m("a1", 2, "assistant", "complete", "完整回答");
      return json({ conversation: {}, messages: [m("u1", 1, "user", "complete", "问"), a] });
    }));
    await useStore.getState().loadMessages("c1");
    expect(useStore.getState().running.c1).toBe("run-1");

    await useStore.getState().stop("c1");
    expect(calls.some((u) => u === "/api/runs/run-1/cancel")).toBe(true);

    await vi.advanceTimersByTimeAsync(POLL_MS + 10);
    expect(useStore.getState().messages.c1[1].content).toBe("部分部分");
    await vi.advanceTimersByTimeAsync(POLL_MS + 10);
    const s = useStore.getState();
    expect(s.running.c1).toBeUndefined();
    expect(s.messages.c1).toHaveLength(2);
    expect(s.messages.c1[1]).toMatchObject({ status: "complete", content: "完整回答" });
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(n).toBe(3); // 终态后停止轮询
  });
});

describe("会话草稿 (R4)", () => {
  it("草稿和已选记忆按会话隔离", () => {
    const st = useStore.getState();
    st.setDraft("A", { text: "A 的草稿", memories: [{ id: "mem", scope: "agent", workspaceId: "w", agentId: "x", content: "c", sourceMessageId: null, pinned: false, createdAt: "" }] });
    st.setDraft("B", { text: "B" });
    const d = useStore.getState().drafts;
    expect(d.A?.text).toBe("A 的草稿");
    expect(d.A?.memories).toHaveLength(1);
    expect(d.B?.memories).toEqual([]);
  });
  it("发送失败保留草稿，成功提交后清理", async () => {
    const st = useStore.getState();
    st.setDraft("A", { text: "hello" });
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "超过输入预算" }, 400)));
    await st.send("A", "hello");
    expect(useStore.getState().drafts.A?.text).toBe("hello");
    expect(useStore.getState().errors.A).toContain("超过输入预算");

    const enc = new TextEncoder();
    const ev = (o: object) => enc.encode(JSON.stringify(o) + "\n");
    const um = { ...m("u9", 1, "user", "complete", "hello"), conversationId: "A" };
    const am = { ...m("a9", 2, "assistant", "streaming"), conversationId: "A" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      start(c) {
        c.enqueue(ev({ type: "start", runId: "r", userMessage: um, assistantMessage: am }));
        c.enqueue(ev({ type: "delta", runId: "r", text: "hi" }));
        c.enqueue(ev({ type: "done", runId: "r", message: { ...am, status: "complete", content: "hi" } }));
        c.close();
      },
    }))));
    await useStore.getState().send("A", "hello");
    const s = useStore.getState();
    expect(s.drafts.A).toBeUndefined();
    expect(s.messages.A.map((x) => x.id)).toEqual(["u9", "a9"]);
    expect(s.running.A).toBeUndefined();
  });
});

describe("恢复轮询失败退避 (F2)", () => {
  it("连续多次恢复请求失败后继续有界退避，服务恢复后收敛", async () => {
    vi.useFakeTimers();
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      n++;
      if (n === 1) return json({ conversation: {}, messages: [m("u1", 1, "user", "complete", "问"), m("a1", 2, "assistant", "streaming", "部")] });
      if (n <= 5) throw new TypeError("Failed to fetch"); // 服务暂时不可达
      return json({ conversation: {}, messages: [m("u1", 1, "user", "complete", "问"), m("a1", 2, "assistant", "complete", "完整")] });
    }));
    await useStore.getState().loadMessages("c1");
    expect(useStore.getState().running.c1).toBe("run-1");
    await vi.advanceTimersByTimeAsync(60_000);
    const s = useStore.getState();
    expect(n).toBe(6);
    expect(s.running.c1).toBeUndefined();
    expect(s.messages.c1[1]).toMatchObject({ status: "complete", content: "完整" });
    expect(s.errors.c1).toBeUndefined();
  });

  it("退避间隔有上限", async () => {
    vi.useFakeTimers();
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      n++;
      if (n === 1) return json({ conversation: {}, messages: [m("a1", 2, "assistant", "streaming")] });
      throw new TypeError("Failed to fetch");
    }));
    await useStore.getState().loadMessages("c1");
    await vi.advanceTimersByTimeAsync(120_000);
    const before = n;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(n - before).toBeGreaterThanOrEqual(5); // 上限约 10s，60s 内至少重试 5 次
    expect(useStore.getState().errors.c1).toMatch(/Retrying|重试/);
  });
});

describe("等待确认期间的新草稿 (F3)", () => {
  function controllable() {
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
    const enc = new TextEncoder();
    return { stream, push: (o: object) => ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n")), close: () => ctrl.close() };
  }
  it("确认事件不清除提交后新写的文本和记忆", async () => {
    const st = useStore.getState();
    st.setDraft("A", { text: "第一条" });
    const c = controllable();
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (release = r))));
    const p = st.send("A", "第一条");
    const mem = { id: "mem2", scope: "agent" as const, workspaceId: "w", agentId: "x", content: "c", sourceMessageId: null, pinned: false, createdAt: "" };
    useStore.getState().setDraft("A", { text: "第二条草稿", memories: [mem] });
    release(new Response(c.stream));
    const um = { ...m("u1", 1, "user", "complete", "第一条"), conversationId: "A" };
    const am = { ...m("a1", 2, "assistant", "streaming"), conversationId: "A" };
    c.push({ type: "start", runId: "r", userMessage: um, assistantMessage: am });
    c.push({ type: "done", runId: "r", message: { ...am, status: "complete" } });
    c.close();
    await p;
    expect(useStore.getState().drafts.A).toMatchObject({ text: "第二条草稿", memories: [mem] });
  });

  it("发送失败时恢复提交内容，且与期间新写的内容合并不丢失", async () => {
    const st = useStore.getState();
    st.setDraft("A", { text: "原消息" });
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (release = r))));
    const p = st.send("A", "原消息");
    useStore.getState().setDraft("A", { text: "补充" });
    release(json({ error: "超过输入预算" }, 400));
    await p;
    const d = useStore.getState().drafts.A!;
    expect(d.text).toContain("原消息");
    expect(d.text).toContain("补充");
  });
});

describe("断流后首次恢复查询失败 (D1)", () => {
  it("继续有界退避重试，保留运行标识与提示，直到服务端确认终态；不重复提交", async () => {
    vi.useFakeTimers();
    const id = "d1";
    const assistant = { ...m("a", 2, "assistant", "streaming"), conversationId: id, runId: "r" };
    const user = { ...m("u", 1, "user", "complete", "hello"), conversationId: id };
    let posts = 0;
    let gets = 0;
    let serverDone = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && String(url).endsWith("/messages")) {
        posts++;
        // 收到 start 后连接在 done 之前结束
        return new Response(JSON.stringify({ type: "start", runId: "r", userMessage: user, assistantMessage: assistant }) + "\n");
      }
      if (String(url).includes("/cancel")) return json({ cancelled: true });
      gets++;
      if (gets <= 3) throw new TypeError("Failed to fetch"); // 首次及之后两次恢复查询都失败
      return json({ conversation: {}, messages: [user, { ...assistant, status: serverDone ? "complete" : "streaming", content: serverDone ? "finished" : "par" }] });
    }));
    useStore.setState({ drafts: { [id]: { text: "hello", memories: [] } } });
    await useStore.getState().send(id, "hello");
    // 首次恢复失败后：运行标识仍在（可停止），有恢复提示
    let s = useStore.getState();
    expect(s.running[id]).toBe("r");
    expect(s.errors[id]).toMatch(/Recovering|Retrying|恢复|重试/);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(gets).toBeGreaterThan(3);
    expect(useStore.getState().running[id]).toBe("r"); // 服务端仍在生成：保持运行态
    serverDone = true;
    await vi.advanceTimersByTimeAsync(15_000);
    s = useStore.getState();
    expect(s.messages[id].at(-1)).toMatchObject({ status: "complete", content: "finished" });
    expect(s.running[id]).toBeUndefined();
    expect(s.errors[id]).toBeUndefined();
    expect(posts).toBe(1); // 不自动重复提交生成请求
  });
});

describe("按交接任务开始 (U4)", () => {
  it("发送交接任务时不移动、不清理输入框中已有的草稿", async () => {
    const enc = new TextEncoder();
    const um = { ...m("u", 1, "user", "complete", "任务"), conversationId: "H" };
    const am = { ...m("a", 2, "assistant", "streaming"), conversationId: "H" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(JSON.stringify({ type: "start", runId: "r", userMessage: um, assistantMessage: am }) + "\n"));
        c.enqueue(enc.encode(JSON.stringify({ type: "done", runId: "r", message: { ...am, status: "complete" } }) + "\n"));
        c.close();
      },
    }))));
    useStore.getState().setDraft("H", { text: "我自己写了一半的问题" });
    await useStore.getState().send("H", "任务", [], { keepDraft: true });
    expect(useStore.getState().drafts.H?.text).toBe("我自己写了一半的问题");
    expect(useStore.getState().messages.H.map((x) => x.id)).toEqual(["u", "a"]);
  });
});
