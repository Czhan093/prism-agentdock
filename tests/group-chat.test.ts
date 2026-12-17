import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildGroupContext, parseMentions, requiredInputTokens } from "@/core/context";
import { streamChat } from "@/server/providers";
import type { Message, ProviderConnection } from "@/core/types";

let repo: typeof import("@/server/repo");
let runs: typeof import("@/server/runs");
let secrets: typeof import("@/server/secrets");
let providerRoute: typeof import("@/app/api/providers/[id]/route");

beforeAll(async () => {
  process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-group-"));
  repo = await import("@/server/repo");
  runs = await import("@/server/runs");
  secrets = await import("@/server/secrets");
  providerRoute = await import("@/app/api/providers/[id]/route");
});

afterEach(() => vi.unstubAllGlobals());

function sseResponse(lines: string[]) {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        lines.forEach((l) => c.enqueue(enc.encode(l)));
        c.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );
}

function makeMockAgents() {
  const p = repo.createProvider({ kind: "mock", name: "演示", baseUrl: "mock://local" });
  const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
  const a1 = repo.saveAgent(null, {
    name: "研究员",
    persona: "严谨分析事实与证据。",
    personaId: null,
    modelConfigId: m.id,
    providerId: p.id,
    model: "mock-1",
    temperature: null,
    color: "#3b82f6",
  });
  const a2 = repo.saveAgent(null, {
    name: "设计师",
    persona: "提出清晰的产品交互方案。",
    personaId: null,
    modelConfigId: m.id,
    providerId: p.id,
    model: "mock-1",
    temperature: null,
    color: "#10b981",
  });
  return { p, m, a1, a2 };
}

describe("安全与流式兼容修复", () => {
  it("修改 Provider 的 baseUrl 到不同主机且未传新密钥时，清除内存中的旧密钥", async () => {
    const p = repo.createProvider({ kind: "openai-compatible", name: "DS", baseUrl: "https://api.deepseek.com" });
    secrets.setSecret(p.id, "sk-old-secret");
    expect(secrets.hasSecret(p.id)).toBe(true);

    // 仅改名称：保留密钥
    const r1 = await providerRoute.PATCH(
      new Request(`http://127.0.0.1/api/providers/${p.id}`, {
        method: "PATCH",
        headers: { host: "127.0.0.1:3210", "x-aw-client": "1", "content-type": "application/json" },
        body: JSON.stringify({ name: "DeepSeek 改名" }),
      }),
      { params: Promise.resolve({ id: p.id }) }
    );
    expect(r1.status).toBe(200);
    expect(secrets.hasSecret(p.id)).toBe(true);

    // 换主机且未传新密钥：清除旧密钥
    const r2 = await providerRoute.PATCH(
      new Request(`http://127.0.0.1/api/providers/${p.id}`, {
        method: "PATCH",
        headers: { host: "127.0.0.1:3210", "x-aw-client": "1", "content-type": "application/json" },
        body: JSON.stringify({ baseUrl: "https://other-host.example.com/v1" }),
      }),
      { params: Promise.resolve({ id: p.id }) }
    );
    expect(r2.status).toBe(200);
    expect(secrets.hasSecret(p.id)).toBe(false);
  });

  it("DeepSeek 等已知云端 openai-compatible 连接未加载密钥时在发送前拦截", () => {
    const p = repo.createProvider({ kind: "openai-compatible", name: "DeepSeek", baseUrl: "https://api.deepseek.com" });
    const a = repo.saveAgent(null, {
      name: "云端助手",
      persona: "测试",
      personaId: null,
      modelConfigId: null,
      providerId: p.id,
      model: "deepseek-chat",
      temperature: null,
      color: "#6366f1",
    });
    const c = repo.createConversation(a.id, "无密钥测试");
    expect(() => runs.startRun({ conversationId: c.id, content: "你好", clientRequestId: "no-key-1", memoryIds: [] })).toThrow(/密钥只保存在内存中/);
  });

  it("SSE 解析容错与推理思考内容捕获（OpenAI 兼容 & Anthropic）", async () => {
    const provOA: ProviderConnection = { id: "p1", kind: "openai-compatible", name: "DS", baseUrl: "https://example.test/v1", createdAt: "", hasSecret: true };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          "data: not-json-keepalive\n\n",
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "先分析问题。" } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: { content: "最终结论。" } }] })}\n\n`,
          "data: [DONE]\n\n",
        ])
      )
    );
    let text = "";
    let reasoning = "";
    await streamChat({
      provider: provOA,
      apiKey: "k",
      model: "deepseek-reasoner",
      system: "s",
      turns: [{ role: "user", content: "hi" }],
      temperature: null,
      maxOutputTokens: 64,
      signal: new AbortController().signal,
      onText: (d) => (text += d),
      onReasoning: (d) => (reasoning += d),
    });
    expect(reasoning).toBe("先分析问题。");
    expect(text).toBe("最终结论。");

    const provAn: ProviderConnection = { id: "p2", kind: "anthropic", name: "Claude", baseUrl: "https://api.anthropic.com/v1", createdAt: "", hasSecret: true };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          "data: {bad\n\n",
          `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "步骤1" } })}\n\n`,
          `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "回答" } })}\n\n`,
          `data: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        ])
      )
    );
    text = "";
    reasoning = "";
    await streamChat({
      provider: provAn,
      apiKey: "k",
      model: "claude-sonnet",
      system: "s",
      turns: [{ role: "user", content: "hi" }],
      temperature: null,
      maxOutputTokens: 64,
      signal: new AbortController().signal,
      onText: (d) => (text += d),
      onReasoning: (d) => (reasoning += d),
    });
    expect(reasoning).toBe("步骤1");
    expect(text).toBe("回答");
  });
});

describe("协作群聊（上下文、接力推进、监督取消与交接）", () => {
  function novaGroup(title: string) {
    const { a1, a2 } = makeMockAgents();
    const ids = [a1, a2].map((a, i) => repo.saveAgent(a.id, {
      ...repo.agentConfigOf(a), name: i ? "Nova QA Copy" : "Nova QA", persona: "Check the evidence.",
    }).id);
    return repo.createGroupConversation({ title, agentIds: ids });
  }

  it("matches the longest member at each @, preserving separate mentions in order", () => {
    const { participants } = novaGroup("Prefixes");
    const [short, long] = participants.map(p => p.agentId);
    expect(parseMentions("@Nova QA Copy", participants)).toEqual([long]);
    expect(parseMentions("@nova qa copy, @Nova QA Copy!", participants)).toEqual([long]);
    expect(parseMentions("@Nova QA Copy，@Nova QA，@Nova QA Copy", participants)).toEqual([long, short]);
    expect(parseMentions("@Nova QA first @Nova QA Copy", participants)).toEqual([short, long]);
    expect(parseMentions("@all", participants)).toEqual([short, long]);
    const named = participants.map((p, i) => ({ ...p, snapshot: { ...p.snapshot, name: i ? "All Star" : "Allie" } }));
    expect(parseMentions("@All Star please review", named)).toEqual([long]);
    expect(parseMentions("@ALL: review", named)).toEqual([short, long]);
  });

  it("attributes each turn to the snapshot speaker, without billing the relay coordinator", async () => {
    const g = novaGroup("Relay accounting");
    const before = repo.usageSummary().reduce((sum, r) => sum + r.runs, 0);
    const [short, long] = g.participants.map(p => p.agentId);
    for (const ids of [[long], [long, short]]) {
      const run = runs.startGroupRelay({
        conversationId: g.id, clientRequestId: crypto.randomUUID(),
        userMessage: { content: "Review" }, speakerAgentIds: ids,
      });
      await new Promise<void>(resolve => run.subscribe(e => { if (e.type === "relay_done") resolve(); }));
    }
    const logs = repo.recentRuns(100).filter(r => r.conversation === g.title);
    expect(logs).toHaveLength(3);
    expect.soft(logs.filter(r => r.purpose === "group-turn").map(r => r.assistant).sort()).toEqual(["Nova QA", "Nova QA Copy"]);
    expect.soft(logs.filter(r => r.model === "mock-1" && r.purpose === "group").map(r => r.assistant)).toEqual(["Nova QA Copy"]);
    expect(repo.usageSummary().reduce((sum, r) => sum + r.runs, 0) - before).toBe(3);
  }, 15000);

  it("keeps legacy turns unattributed and counts actual models named group-relay", () => {
    const g = novaGroup("Legacy");
    const turnId = repo.recordBackgroundRun({ conversationId: g.id, model: "group-relay", purpose: "group-turn", status: "complete", usage: null, error: null });
    expect(repo.recentRuns(100).find(r => r.id === turnId)?.assistant).toBeNull();
    expect(repo.usageSummary().find(r => r.model === "group-relay")?.runs).toBe(1);
  });

  it("uses English for group context labels and demo replies, preserving the original user text", async () => {
    const g = novaGroup("English demo");
    const { planContext } = await import("@/server/context-plan");
    const content = "Review this draft.";
    const turn = repo.insertMessage({ conversationId: g.id, role: "user", content, status: "complete", runId: null, meta: {} });
    const plan = () => planContext(g, [turn], [], g.participants[1], "Discuss").ctx;
    repo.setSetting("locale", "zh-CN");
    expect(plan().turns[0].content).toContain("【用户】");
    repo.setSetting("locale", "en");
    const ctx = plan();
    const speaker = g.participants[1];
    const estimate = requiredInputTokens(speaker.snapshot, [], [], content, {
      speaker, participants: g.participants, goal: g.groupGoal, english: true,
    });
    expect(estimate).toBe(planContext(g, [turn], [], speaker).ctx.estimatedInputTokens);
    expect.soft(ctx.system + ctx.turns[0].content).not.toMatch(/\p{Script=Han}/u);
    expect(ctx.turns[0].content).toContain(content);
    const run = runs.startGroupRelay({ conversationId: g.id, clientRequestId: "en-demo", speakerAgentIds: [g.participants[1].agentId] });
    await new Promise<void>(resolve => run.subscribe(e => { if (e.type === "relay_done") resolve(); }));
    const reply = repo.listMessages(g.id).at(-1)!.content;
    expect(reply).toContain("I am **Nova QA Copy**");
    expect(reply).toContain(content);
    expect(reply).not.toMatch(/\p{Script=Han}/u);
  });
  it("parseMentions 按出现顺序解析 @提及，支持 @所有人", () => {
    const { a1, a2 } = makeMockAgents();
    const g = repo.createGroupConversation({ title: "测试群", agentIds: [a1.id, a2.id] });
    expect(parseMentions("请 @设计师 先看下，再让 @研究员 补充", g.participants)).toEqual([a2.id, a1.id]);
    expect(parseMentions("@所有人 一起讨论这个方案", g.participants)).toEqual([a1.id, a2.id]);
    expect(parseMentions("普通消息没有提及任何人", g.participants)).toEqual([]);
  });

  it("buildGroupContext 保持发言者独立身份，把其他成员映射为带标签的 user 消息，且末条恒为 user", () => {
    const { a1, a2 } = makeMockAgents();
    const g = repo.createGroupConversation({ title: "方案群", groupGoal: "产出 MVP 方案", agentIds: [a1.id, a2.id] });
    const history: Message[] = [
      { id: "m1", conversationId: g.id, sequence: 1, role: "user", content: "我们做一个咖啡工具", status: "complete", runId: null, meta: {}, createdAt: "" },
      {
        id: "m2",
        conversationId: g.id,
        sequence: 2,
        role: "assistant",
        content: "我建议先做冲煮计时器",
        status: "complete",
        runId: "r1",
        meta: { speaker: { agentId: a1.id, name: a1.name, color: a1.color } },
        createdAt: "",
      },
    ];

    // 轮到设计师发言：研究员的话应标记为【研究员】并作为 user 视角输入
    const ctx2 = buildGroupContext({ speaker: g.participants[1], participants: g.participants, groupGoal: g.groupGoal, history });
    expect(ctx2.system).toContain("你是「设计师」");
    expect(ctx2.system).toContain("产出 MVP 方案");
    expect(ctx2.turns[ctx2.turns.length - 1].role).toBe("user");
    expect(ctx2.turns.map((t) => t.content).join("\n")).toContain("【研究员】\n我建议先做冲煮计时器");

    // 轮到研究员再次发言：自己的上一条是 assistant，末尾自动补协作提示以保证最后一条为 user
    const ctx1 = buildGroupContext({ speaker: g.participants[0], participants: g.participants, groupGoal: g.groupGoal, history });
    expect(ctx1.turns.some((t) => t.role === "assistant" && t.content === "我建议先做冲煮计时器")).toBe(true);
    expect(ctx1.turns[ctx1.turns.length - 1].role).toBe("user");
  });

  it("群聊监督接力：用户发指导后两位助手依次协作发言，第二位能看到第一位的回复，并支持一键交接", async () => {
    const { p, a1, a2 } = makeMockAgents();
    const g = repo.createGroupConversation({ title: "产品协作群", groupGoal: "先分析再设计", agentIds: [a1.id, a2.id] });

    // 删除连接保护应包含群聊成员快照
    const refs = repo.providerReferences(p.id);
    expect(refs.conversations.some((c) => c.id === g.id)).toBe(true);

    // 1. 仅发用户指导（不触发发言）
    const noteRun = runs.startGroupRelay({
      conversationId: g.id,
      clientRequestId: "g-note-1",
      userMessage: { content: "请围绕便携咖啡杯给出方案" },
      speakerAgentIds: [],
    });
    expect(noteRun.immediateDone?.type).toBe("relay_done");
    expect(repo.listMessages(g.id)).toHaveLength(1);

    // 2. 监督式按顺序推进 1 轮（研究员 → 设计师）
    const relay = runs.startGroupRelay({
      conversationId: g.id,
      clientRequestId: "g-relay-1",
      speakerAgentIds: [a1.id, a2.id],
    });
    const events: string[] = [];
    await new Promise<void>((res) => {
      relay.subscribe((e) => {
        events.push(e.type);
        if (e.type === "relay_done") res();
      });
    });
    expect(events).toContain("turn_start");
    expect(events).toContain("relay_done");

    const msgs = repo.listMessages(g.id);
    expect(msgs).toHaveLength(3);
    expect(msgs[1].meta.speaker?.name).toBe("研究员");
    expect(msgs[2].meta.speaker?.name).toBe("设计师");
    // 设计师的模拟回复里引用了研究员的发言（证明上下文串联生效）
    expect(msgs[2].content).toContain("研究员");

    // 3. 把群聊成果一键交接到一个单人对话
    const solo = repo.createConversation(a2.id, "落地执行");
    const h = repo.deliverHandoff({
      idempotencyKey: "from-group-1",
      sourceConversationId: g.id,
      targetConversationId: solo.id,
      sourceMessageIds: msgs.map((m) => m.id),
      task: "根据群聊结论输出最终文档",
      content: msgs.map((m) => m.content).join("\n\n"),
    });
    expect(h.duplicate).toBe(false);
    const soloMsgs = repo.listMessages(solo.id);
    expect(soloMsgs[0].role).toBe("handoff");
    expect(soloMsgs[0].meta.handoff?.sourceAgentName).toContain("群聊");
  });

  it("群聊接力中途暂停：立刻停止当前发言，后续排队的助手不再发言", async () => {
    const { a1, a2 } = makeMockAgents();
    const g = repo.createGroupConversation({ title: "暂停测试群", agentIds: [a1.id, a2.id] });
    const relay = runs.startGroupRelay({
      conversationId: g.id,
      clientRequestId: "g-cancel-1",
      userMessage: { content: "开始讨论" },
      speakerAgentIds: [a1.id, a2.id],
    });

    const done = new Promise<{ completed: number; cancelled: boolean }>((res) => {
      relay.subscribe((e) => {
        if (e.type === "turn_start" && e.step === 1) {
          setTimeout(() => runs.cancelRun(relay.runId), 30);
        }
        if (e.type === "relay_done") res({ completed: e.completed, cancelled: e.cancelled });
      });
    });

    const result = await done;
    expect(result.cancelled).toBe(true);
    expect(result.completed).toBe(0);
    const assistantMsgs = repo.listMessages(g.id).filter((m) => m.role === "assistant");
    expect(assistantMsgs).toHaveLength(1);
    expect(assistantMsgs[0].status).toBe("cancelled");
  });

  it("更新群聊成员设定后，点同步可刷新全部成员快照", () => {
    const { a1, a2 } = makeMockAgents();
    const g = repo.createGroupConversation({ title: "版本群", agentIds: [a1.id, a2.id] });
    expect(g.participants[0].agentRevision).toBe(1);

    repo.saveAgent(a1.id, { ...repo.agentConfigOf(a1), persona: "更新后的严谨风格" });
    const stillOld = repo.getConversation(g.id)!;
    expect(stillOld.participants[0].agentRevision).toBe(1);

    const synced = repo.updateConversation(g.id, { applyLatestAgent: true });
    expect(synced.participants[0].agentRevision).toBe(2);
    expect(synced.participants[0].snapshot.persona).toBe("更新后的严谨风格");
  });
});
