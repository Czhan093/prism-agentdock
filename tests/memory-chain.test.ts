import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentConfig, Memory, Message } from "@/core/types";
import { chainParams, dedupeFacts, parseChainResult, planChain, selectRecall, similarity, type Episode } from "@/core/memory-chain";
import { buildContext } from "@/core/context";

let seq = 0;
const msg = (role: Message["role"], content: string): Message => ({ id: `m${++seq}`, conversationId: "c", sequence: seq, role, content, status: "complete", runId: null, meta: {}, createdAt: "" });
const mem = (id: string, content: string, pinned = false): Memory => ({ id, scope: "agent", workspaceId: "w", agentId: "a", content, sourceMessageId: null, pinned, createdAt: "" });
const agent: AgentConfig = { name: "测试助手", persona: "简洁", personaId: null, modelConfigId: null, providerId: "p", model: "m", temperature: null, color: "#000000" };

describe("记忆链：何时整理", () => {
  const p = { recentTokens: 200, triggerTokens: 150, maxChunkTokens: 400 };
  it("旧内容不足阈值时不整理（不产生调用）", () => {
    seq = 0;
    const h = [msg("user", "你好"), msg("assistant", "你好！")];
    expect(planChain(h, null, p)).toBeNull();
  });
  it("留出最近的原文，只整理更早的部分；不以用户消息结尾；单次有上限", () => {
    seq = 0;
    const h: Message[] = [];
    for (let i = 0; i < 12; i++) h.push(msg("user", `第${i}个问题` + "问".repeat(60)), msg("assistant", `第${i}个回答` + "答".repeat(60)));
    const chunk = planChain(h, null, p)!;
    expect(chunk.length).toBeGreaterThan(0);
    expect(chunk[0].sequence).toBe(1);
    expect(chunk[chunk.length - 1].role).toBe("assistant");
    const last = h[h.length - 1];
    expect(chunk.some((m) => m.id === last.id)).toBe(false); // 最近的保留原文
    const tokens = chunk.reduce((n, m) => n + [...m.content].length, 0);
    expect(tokens).toBeLessThanOrEqual(p.maxChunkTokens + 80);
  });
  it("已被摘要覆盖的消息不再重复整理", () => {
    seq = 0;
    const h: Message[] = [];
    for (let i = 0; i < 12; i++) h.push(msg("user", "问".repeat(60)), msg("assistant", "答".repeat(60)));
    const ep: Episode = { id: "e", conversationId: "c", seqTo: 20, summary: "s", prevId: null, createdAt: "" };
    const chunk = planChain(h, ep, p);
    expect(chunk === null || chunk.every((m) => m.sequence > 20)).toBe(true);
  });
  it("参数随输入预算缩放，并有上下限", () => {
    expect(chainParams(12000)).toEqual({ recentTokens: 4000, triggerTokens: 3000, maxChunkTokens: 6000 });
    expect(chainParams(1000).triggerTokens).toBe(400);
  });
});

describe("记忆链：解析、去重与调用", () => {
  it("解析 JSON 结果；包了说明文字也能解析；不是 JSON 时把全文当摘要、不抽取事实", () => {
    expect(parseChainResult('{"summary":"用户在做游戏","facts":["用户用 Unity"]}')).toEqual({ summary: "用户在做游戏", facts: ["用户用 Unity"] });
    expect(parseChainResult('好的：\n```json\n{"summary":"s","facts":["f1","f2"]}\n```').facts).toEqual(["f1", "f2"]);
    expect(parseChainResult("这是一段普通文字")).toEqual({ summary: "这是一段普通文字", facts: [] });
  });
  it("与已有记忆相同或高度相似的事实不重复保存", () => {
    const kept = dedupeFacts(["用户喜欢简洁的回答", "用户的猫叫豆豆", "用户的猫叫豆豆。", "嗯"], ["用户喜欢简洁回答"]);
    expect(kept).toEqual(["用户的猫叫豆豆"]);
    expect(similarity("用户住在杭州", "用户住在杭州市")).toBeGreaterThan(0.6);
  });
  it("本地调用：固定的优先，其余按相关度；不相关的不带；受数量和 token 上限约束", () => {
    const list = [mem("1", "用户的猫叫豆豆"), mem("2", "用户正在用 Unity 做一款游戏"), mem("3", "用户喜欢简洁的回答", true), mem("4", "用户住在杭州")];
    const r = selectRecall(list, "我的猫最近不爱吃饭怎么办", { maxTokens: 600, maxItems: 8 });
    expect(r.map((m) => m.id)).toEqual(["3", "1"]);
    expect(selectRecall(list, "猫", { maxTokens: 600, maxItems: 1 }).map((m) => m.id)).toEqual(["3"]);
  });
});

describe("上下文：摘要与自动记忆", () => {
  it("有摘要时，被覆盖的旧消息不再以原文发送；摘要放在最前；自动记忆与手动选中的合并去重", () => {
    seq = 0;
    const h = [msg("user", "很早的问题：我的猫叫豆豆"), msg("assistant", "记住了"), msg("user", "最近的问题"), msg("assistant", "最近的回答"), msg("user", "现在的问题")];
    const ctx = buildContext({
      agent, history: h, budget: 4000,
      summary: { text: "用户养了一只叫豆豆的猫。", seqTo: 2 },
      memories: [mem("1", "用户的猫叫豆豆")],
      recalled: [mem("1", "用户的猫叫豆豆"), mem("2", "用户喜欢简洁")],
    });
    const all = ctx.turns.map((t) => t.content).join("\n");
    expect(ctx.turns[0].content).toContain("较早对话的摘要");
    expect(all).not.toContain("很早的问题");
    expect(all).toContain("最近的问题");
    expect(all.match(/用户的猫叫豆豆/g)?.length).toBe(1);
    expect(ctx.usedSummary).toBe(true);
    expect(ctx.recalledIds).toEqual(["2"]);
    expect(ctx.trimmedCount).toBe(0);
  });
  it("预算放不下摘要时退回原文裁剪，不报错", () => {
    seq = 0;
    const h = [msg("user", "问"), msg("assistant", "答"), msg("user", "现在")];
    const ctx = buildContext({ agent, history: h, budget: 120, summary: { text: "长".repeat(3000), seqTo: 2 } });
    expect(ctx.usedSummary).toBe(false);
  });
});

describe("记忆链：端到端（Mock 模型、隔离数据库）", () => {
  let repo: typeof import("@/server/repo");
  let runs: typeof import("@/server/runs");
  let chain: typeof import("@/server/memory-chain");
  let parseAgent: typeof import("@/server/validate").parseAgent;
  beforeAll(async () => {
    process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-chain-"));
    process.env.AW_INPUT_BUDGET = "1500";
    repo = await import("@/server/repo");
    runs = await import("@/server/runs");
    chain = await import("@/server/memory-chain");
    parseAgent = (await import("@/server/validate")).parseAgent;
  });
  const send = (cid: string, text: string, rid: string) =>
    new Promise<Message>((res, rej) => {
      try {
        const r = runs.startRun({ conversationId: cid, content: text, clientRequestId: rid, memoryIds: [] });
        r.subscribe((e) => e.type === "done" && res(e.message));
      } catch (e) {
        rej(e);
      }
    });
  function setup(memoryAuto = true) {
    const p = repo.createProvider({ kind: "mock", name: "mock", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const a = repo.saveAgent(null, parseAgent({ name: "测试助手", modelConfigId: m.id, persona: "简洁", memory: { auto: memoryAuto } }));
    return { a, c: repo.createConversation(a.id, "长对话") };
  }

  it("长对话自动整理为摘要并记住事实；下一次请求使用摘要和相关记忆；重复事实不重复保存", async () => {
    const { a, c } = setup();
    await send(c.id, "我叫小林，我的猫叫豆豆。请记住。", "r0");
    for (let i = 1; i <= 8; i++) await send(c.id, `第${i}个话题：` + "随便聊聊天气和日常安排".repeat(6), `r${i}`);
    // 每次回答完成后会在后台检查并整理；这里再补跑几次，确保积累的旧内容都被整理
    for (let i = 0; i < 6; i++) await chain.maybeUpdateChain(c.id);
    const eps = repo.listEpisodes(c.id);
    expect(eps.length).toBeGreaterThan(0);
    expect(eps[0].summary).toContain("豆豆");
    for (let i = 1; i < eps.length; i++) {
      expect(eps[i].prevId).toBe(eps[i - 1].id); // 链式
      expect(eps[i].seqTo).toBeGreaterThan(eps[i - 1].seqTo);
    }
    const auto = repo.listMemories(c.workspaceId, a.id).filter((m) => m.origin === "auto");
    expect(auto.some((m) => /豆豆/.test(m.content))).toBe(true);
    expect(new Set(auto.map((m) => m.content)).size).toBe(auto.length); // 不重复
    const reply = await send(c.id, "我的猫叫什么名字？", "r-q");
    expect(reply.meta.memoryUsed?.summary).toBe(true);
    expect(reply.meta.memoryUsed?.recalled).toBeGreaterThan(0);
    // 原始记录完整保留
    expect(repo.listMessages(c.id).find((m) => m.content.startsWith("我叫小林"))).toBeTruthy();
    // 整理调用记为“memory”用途，不占用会话的生成中状态
    const memRuns = repo.usageSummary();
    expect(memRuns.length).toBeGreaterThan(0);
    expect(repo.hasActiveRun(c.id)).toBe(false);
  }, 90_000);

  it("删除的自动记忆不再被调用", async () => {
    const { a, c } = setup();
    repo.createMemory({ scope: "agent", workspaceId: c.workspaceId, agentId: a.id, content: "用户的狗叫旺财", origin: "auto" });
    const id = repo.listMemories(c.workspaceId, a.id)[0].id;
    let reply = await send(c.id, "我的狗叫什么", "d1");
    expect(reply.meta.memoryUsed?.recalled).toBe(1);
    repo.deleteMemory(id);
    reply = await send(c.id, "我的狗叫什么呢", "d2");
    expect(reply.meta.memoryUsed?.recalled).toBe(0);
  }, 30_000);

  it("关闭长期记忆的助手：不整理、不调用记忆", async () => {
    const { a, c } = setup(false);
    repo.createMemory({ scope: "agent", workspaceId: c.workspaceId, agentId: a.id, content: "用户的猫叫豆豆" });
    for (let i = 0; i < 8; i++) await send(c.id, "我的猫叫豆豆" + "聊聊天".repeat(20), `off${i}`);
    expect(await chain.maybeUpdateChain(c.id)).toBe("skipped");
    expect(repo.listEpisodes(c.id)).toHaveLength(0);
    const reply = await send(c.id, "我的猫叫什么", "off-q");
    expect(reply.meta.memoryUsed).toBeUndefined();
  }, 90_000);
});

describe("会话快照包含长期记忆设置", () => {
  it("助手的长期记忆开关会写入新会话的配置快照（关闭时会话也关闭）", async () => {
    const repo = await import("@/server/repo");
    const { parseAgent } = await import("@/server/validate");
    const p = repo.createProvider({ kind: "mock", name: "snap", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const off = repo.saveAgent(null, parseAgent({ name: "关", modelConfigId: m.id, memory: { auto: false } }));
    const on = repo.saveAgent(null, parseAgent({ name: "开", modelConfigId: m.id }));
    expect(repo.createConversation(off.id, "x").snapshot.memory).toEqual({ auto: false });
    expect(repo.createConversation(on.id, "y").snapshot.memory).toEqual({ auto: true });
  });
});

describe("本地调用的相关度（真实测试中发现的问题）", () => {
  it("长问题不会稀释分数；“我的猫叫什么”能找到“用户养了一只名叫豆豆的橘猫”；无关记忆不带", async () => {
    const { selectRecall, recallScore } = await import("@/core/memory-chain");
    const facts = [mem("n", "用户的名字叫小林。"), mem("c", "用户养了一只名叫豆豆的橘猫。"), mem("a", "用户对花生过敏。"), mem("h", "用户住在杭州。"), mem("u", "用户正在用 Unity 做游戏。")];
    const longPrev = "咖啡起源于埃塞俄比亚，传说牧羊人发现山羊吃了某种果实后格外兴奋……".repeat(4);
    const q = "我叫什么名字？我的猫叫什么？我对什么过敏？请分别简短回答，不知道就说不知道。\n" + longPrev;
    const ids = selectRecall(facts, q, { maxTokens: 600, maxItems: 8 }).map((m) => m.id).sort();
    expect(ids).toEqual(["a", "c", "n"]);
    expect(recallScore("用户住在杭州。", q)).toBeLessThan(0.12);
  });
});
