import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Message } from "@/core/types";
// @ts-expect-error 纯 JS 脚本模块
import { startMockService } from "../scripts/mock-model-service.mjs";

/**
 * 长期记忆的开关、摘要与删除行为（用户旅程：开启 → 生成摘要 → 删除单条记忆 → 清除/修改摘要 → 关闭并应用到旧对话）。
 * 使用本地模拟模型服务（OpenAI 兼容协议），直接核对每次请求实际发给模型的内容，以及后台整理是否发生。
 */
type Service = { baseUrl: string; state: { chainDelayMs: number; chainFails: boolean }; chats(): { text: string }[]; chains(): { text: string }[]; close(): Promise<void> };
let service: Service;
let repo: typeof import("@/server/repo");
let runs: typeof import("@/server/runs");
let chain: typeof import("@/server/memory-chain");
let dbm: typeof import("@/server/db");
let parseAgent: typeof import("@/server/validate").parseAgent;
let route: typeof import("@/app/api/conversations/[id]/memory/route");

const SUMMARY = "较早对话的摘要";
const RECALL = "【参考资料｜记忆库】";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-memory-manage-"));
  process.env.AW_INPUT_BUDGET = "1500";
  service = await startMockService();
  repo = await import("@/server/repo");
  runs = await import("@/server/runs");
  chain = await import("@/server/memory-chain");
  dbm = await import("@/server/db");
  parseAgent = (await import("@/server/validate")).parseAgent;
  route = await import("@/app/api/conversations/[id]/memory/route");
});
afterAll(() => service.close());

let n = 0;
function setup(memoryAuto = true) {
  const p = repo.createProvider({ kind: "openai-compatible", name: `本地模拟 ${++n}`, baseUrl: service.baseUrl });
  const m = repo.createModel({ providerId: p.id, modelId: "solo-model" }).model;
  const a = repo.saveAgent(null, parseAgent({ name: `助手${n}`, modelConfigId: m.id, persona: "简洁", memory: { auto: memoryAuto } }));
  return { a, m, c: repo.createConversation(a.id, `对话 ${n}`) };
}
const send = (cid: string, text: string) =>
  new Promise<Message>((res, rej) => {
    try {
      const r = runs.startRun({ conversationId: cid, content: text, clientRequestId: crypto.randomUUID(), memoryIds: [] });
      r.subscribe((e) => e.type === "done" && res(e.message));
    } catch (e) {
      rej(e);
    }
  });
/** 等后台整理结束，再补跑几次，确保该整理的都整理完 */
async function settle(cid: string) {
  for (let i = 0; i < 4; i++) {
    while (chain.isOrganizing(cid)) await sleep(10);
    await chain.maybeUpdateChain(cid);
  }
}
const fill = async (cid: string, count: number, tag: string) => {
  for (let i = 1; i <= count; i++) await send(cid, `${tag}第${i}个话题：` + "随便聊聊天气和日常安排".repeat(10));
};
/** 发一条消息，返回回答和这次实际发给模型的全部内容 */
async function ask(cid: string, text: string) {
  const reply = await send(cid, text);
  return { reply, sent: service.chats().at(-1)!.text };
}
const memoryRuns = (cid: string) => (dbm.db().prepare("SELECT COUNT(*) AS n FROM runs WHERE conversation_id=? AND purpose='memory'").get(cid) as { n: number }).n;
const manifestKinds = (runId: string | null) =>
  (JSON.parse(String((dbm.db().prepare("SELECT manifest FROM runs WHERE id=?").get(runId) as { manifest: string }).manifest)) as { kind: string }[]).map((x) => x.kind);
const autoMemories = (c: { workspaceId: string; agentId: string }) => repo.listMemories(c.workspaceId, c.agentId).filter((m) => m.origin === "auto");
/** 开启长期记忆、已经有摘要并自动记住“豆豆”的对话 */
async function seeded() {
  const s = setup();
  await send(s.c.id, "我叫小林，我的猫叫豆豆。请记住。");
  await fill(s.c.id, 9, "前期");
  await settle(s.c.id);
  return s;
}
const call = async (method: "GET" | "PATCH" | "DELETE" | "POST", id: string, body?: unknown) => {
  const req = new Request(`http://127.0.0.1:3210/api/conversations/${id}/memory`, {
    method, headers: { host: "127.0.0.1:3210", "x-aw-client": "1", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  });
  const res = await route[method](req, { params: Promise.resolve({ id }) });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> & { error?: string } };
};

describe("用户旅程：开启 → 生成摘要 → 删除单条记忆 → 清除摘要 → 关闭并应用到旧对话", () => {
  it("每一步的回答实际使用的资料与界面说明一致；清除的摘要不会被后台整理立刻写回", async () => {
    const { a, m, c } = await seeded();

    // 1. 开启：长对话生成了摘要并自动记住事实；回答同时参考摘要和相关记忆
    let state = chain.memoryState(repo.getConversation(c.id)!);
    expect(state.enabled).toBe(true);
    expect(state.episodes.length).toBeGreaterThan(0);
    expect(state.episodes.at(-1)!.summary).toContain("豆豆");
    expect(state.clearedTo).toBeNull();
    const fact = autoMemories(c).find((x) => x.content.includes("豆豆"))!;
    expect(fact).toBeTruthy();
    let r = await ask(c.id, "我的猫叫什么名字？");
    expect(r.sent).toContain(SUMMARY);
    expect(r.sent).toContain(RECALL);
    expect(r.reply.meta.memoryUsed).toEqual({ summary: true, recalled: 1 });
    expect(manifestKinds(r.reply.runId)).toEqual(expect.arrayContaining(["summary", "memory"]));

    // 2. 删除记忆库里的这一条：记忆库知道它来自哪个对话、该对话有摘要（界面据此说明影响范围）
    const listed = repo.listAllMemories(c.workspaceId).find((x) => x.id === fact.id)!;
    expect(listed.source).toEqual({ conversationId: c.id, title: c.title, hasSummary: true });
    repo.deleteMemory(fact.id);
    r = await ask(c.id, "我的猫叫什么名字呢？");
    expect(r.reply.meta.memoryUsed).toEqual({ summary: true, recalled: 0 }); // 记忆不再被调用
    expect(r.sent).not.toContain(RECALL);
    // 影响范围只到记忆库：同一事实仍在这个对话的摘要里，回答仍会参考摘要（需要用户另行修改或清除摘要）
    expect(r.sent).toContain(SUMMARY);
    expect(r.sent).toContain("豆豆");

    // 3. 清除这个对话的摘要：聊天原文保留，回答不再参考摘要
    const coveredTo = state.episodes.at(-1)!.seqTo;
    const before = { chains: service.chains().length, runs: memoryRuns(c.id), messages: repo.listMessages(c.id).length };
    repo.replaceSummary(c.id, null);
    state = chain.memoryState(repo.getConversation(c.id)!);
    expect(state.episodes).toEqual([]);
    expect(state.clearedTo).toBe(coveredTo);
    expect(repo.listMessages(c.id)).toHaveLength(before.messages);
    expect(repo.listMessages(c.id)[0].content).toContain("豆豆"); // 原文仍在
    r = await ask(c.id, "我的猫叫什么名字来着？");
    expect(r.sent).not.toContain(SUMMARY);
    expect(r.reply.meta.memoryUsed).toEqual({ summary: false, recalled: 0 });
    expect(manifestKinds(r.reply.runId)).not.toContain("summary");
    // 后台整理没有立刻把刚清除的摘要写回来：没有新的整理调用、没有摘要、没有重新记住“豆豆”
    await settle(c.id);
    expect(service.chains().length).toBe(before.chains);
    expect(memoryRuns(c.id)).toBe(before.runs);
    expect(chain.memoryState(repo.getConversation(c.id)!).episodes).toEqual([]);
    expect(autoMemories(c).some((x) => x.content.includes("豆豆"))).toBe(false);

    // 之后新增的对话积累够了会另外整理：只整理清除范围之后的内容，不带回已清除的部分
    await fill(c.id, 9, "后期");
    await settle(c.id);
    state = chain.memoryState(repo.getConversation(c.id)!);
    expect(state.episodes.length).toBeGreaterThan(0);
    expect(state.clearedTo).toBeNull();
    expect(state.episodes.at(-1)!.seqTo).toBeGreaterThan(coveredTo);
    expect(state.episodes.at(-1)!.summary).not.toContain("豆豆");
    const laterChains = service.chains().slice(before.chains);
    expect(laterChains.length).toBeGreaterThan(0);
    expect(laterChains[0].text).toContain("已有摘要：\n（无）"); // 从空白开始，不以清除前的摘要为基础
    expect(laterChains.some((x) => x.text.includes("豆豆"))).toBe(false);
    expect(autoMemories(c).some((x) => x.content.includes("豆豆"))).toBe(false);

    // 4. 关闭助手的长期记忆，并把新设定用于这个旧对话：摘要保留，但回答不再使用摘要和自动记忆，也不再整理
    repo.createMemory({ scope: "agent", workspaceId: c.workspaceId, agentId: a.id, content: "用户的猫是橘猫" });
    repo.saveAgent(a.id, parseAgent({ name: a.name, modelConfigId: m.id, persona: "简洁", memory: { auto: false } }));
    expect(chain.memoryState(repo.getConversation(c.id)!).enabled).toBe(true); // 应用之前，这个对话仍按旧设定
    repo.updateConversation(c.id, { applyLatestAgent: true });
    state = chain.memoryState(repo.getConversation(c.id)!);
    expect(state.enabled).toBe(false);
    expect(state.episodes.length).toBeGreaterThan(0); // 已有摘要没有被删除
    const off = { chains: service.chains().length, episodes: state.episodes.length };
    r = await ask(c.id, "我的猫是什么猫？");
    expect(r.sent).not.toContain(SUMMARY);
    expect(r.sent).not.toContain(RECALL);
    expect(r.reply.meta.memoryUsed).toBeUndefined();
    expect(manifestKinds(r.reply.runId).filter((k) => k === "summary" || k === "memory")).toEqual([]);
    await fill(c.id, 9, "关闭后");
    await settle(c.id);
    expect(service.chains().length).toBe(off.chains);
    expect(chain.memoryState(repo.getConversation(c.id)!).episodes).toHaveLength(off.episodes);
  }, 120_000);
});

describe("管理当前对话的摘要", () => {
  it("修改摘要：改后的文字取代整条摘要链，覆盖范围不变；下一次回答用的是改后的摘要", async () => {
    const { c } = await seeded();
    for (const x of autoMemories(c)) repo.deleteMemory(x.id);
    const before = chain.memoryState(repo.getConversation(c.id)!).episodes.at(-1)!;
    const res = await call("PATCH", c.id, { summary: "  用户叫小林，聊过天气和日常安排。 " });
    expect(res.status).toBe(200);
    const eps = chain.memoryState(repo.getConversation(c.id)!).episodes;
    expect(eps).toHaveLength(1);
    expect(eps[0].summary).toBe("用户叫小林，聊过天气和日常安排。");
    expect(eps[0].seqTo).toBe(before.seqTo);
    expect(eps[0].id).not.toBe(before.id);
    // 旧摘要的文字不再保存在摘要表里
    expect(repo.listEpisodes(c.id).some((e) => e.summary.includes("豆豆"))).toBe(false);
    const r = await ask(c.id, "我们之前聊过什么？");
    expect(r.sent).toContain("用户叫小林，聊过天气和日常安排。");
    expect(r.sent).not.toContain("豆豆"); // 被摘要覆盖的原文不再发送，改掉的内容也不在摘要里
    expect(repo.listMessages(c.id)[0].content).toContain("豆豆"); // 原文仍完整保存
  }, 60_000);

  it("接口：读取现状；空摘要或没有摘要时拒绝修改；清除可重复执行；对话不存在时报错", async () => {
    const { c } = await seeded();
    let res = await call("GET", c.id);
    expect(res.data).toMatchObject({ enabled: true, clearedTo: null, organizing: false });
    expect((res.data.episodes as unknown[]).length).toBeGreaterThan(0);
    res = await call("PATCH", c.id, { summary: "   " });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/清除摘要/);
    expect((await call("PATCH", c.id, { summary: "长".repeat(2001) })).status).toBe(400);
    res = await call("DELETE", c.id);
    expect(res.data).toMatchObject({ episodes: [], enabled: true });
    expect(res.data.clearedTo).toBeGreaterThan(0);
    const again = await call("DELETE", c.id);
    expect(again.data.clearedTo).toBe(res.data.clearedTo);
    expect((await call("PATCH", c.id, { summary: "新摘要" })).data.error).toMatch(/还没有摘要/);
    // 清除后，记忆库里来自这个对话的条目显示为“该对话没有摘要”
    const fromHere = repo.listAllMemories(c.workspaceId).filter((x) => x.source?.conversationId === c.id);
    expect(fromHere.length).toBeGreaterThan(0);
    expect(fromHere.every((x) => x.source!.hasSummary === false)).toBe(true);
    // 没有摘要的新对话：清除是空操作
    const fresh = setup();
    expect((await call("DELETE", fresh.c.id)).data).toMatchObject({ episodes: [], clearedTo: null });
    expect((await call("GET", "no-such-conversation")).status).toBe(400);
  }, 60_000);
});

describe("删除并不再自动记住", () => {
  const remention = async (cid: string) => {
    await send(cid, "我叫小林，我的猫叫豆豆。请记住。");
    await fill(cid, 9, "再次提到后");
    await settle(cid);
  };

  it("普通删除后再次提到会重新记住；选了“不再自动记住”则不会，名单可查看、可移出", async () => {
    // 对照：普通删除
    const plain = await seeded();
    repo.deleteMemory(autoMemories(plain.c).find((x) => x.content.includes("豆豆"))!.id);
    await remention(plain.c.id);
    expect(autoMemories(plain.c).some((x) => x.content.includes("豆豆"))).toBe(true);

    // 删除并不再自动记住
    const { c } = await seeded();
    const fact = autoMemories(c).find((x) => x.content.includes("豆豆"))!;
    repo.deleteMemory(fact.id, { block: true });
    expect(repo.listMemories(c.workspaceId, c.agentId).some((x) => x.id === fact.id)).toBe(false); // 不再是记忆
    expect(repo.listAllMemories(c.workspaceId).some((x) => x.id === fact.id)).toBe(false);
    const blocked = repo.listAllMemories(c.workspaceId, "", { blocked: true }).find((x) => x.id === fact.id)!;
    expect(blocked).toMatchObject({ blocked: true, content: fact.content });
    const r = await ask(c.id, "我的猫叫什么名字？");
    expect(r.sent).not.toContain(RECALL); // 名单里的文字不会被调用
    const chains = service.chains().length;
    await remention(c.id);
    expect(service.chains().length).toBeGreaterThan(chains); // 确实又整理过，且模型再次给出了这条事实
    expect(autoMemories(c).some((x) => x.content.includes("豆豆"))).toBe(false);
    // 名单只对这位助手生效，不影响另一位助手（plain 对话的助手已经重新记住）
    expect(repo.listBlockedMemories(plain.c.workspaceId, plain.c.agentId)).toEqual([]);

    // 移出名单：文字抹去，之后可以重新记住
    repo.deleteMemory(fact.id);
    expect(repo.listBlockedMemories(c.workspaceId, c.agentId)).toEqual([]);
    await remention(c.id);
    expect(autoMemories(c).some((x) => x.content.includes("豆豆"))).toBe(true);
  }, 120_000);
});

describe("把普通消息移出上下文", () => {
  let messageRoute: typeof import("@/app/api/messages/[id]/route");
  beforeAll(async () => {
    messageRoute = await import("@/app/api/messages/[id]/route");
  });
  const setExcluded = async (id: string, excluded: boolean) => {
    const req = new Request(`http://127.0.0.1:3210/api/messages/${id}`, {
      method: "PATCH", headers: { host: "127.0.0.1:3210", "x-aw-client": "1", "content-type": "application/json" }, body: JSON.stringify({ excluded }),
    });
    const res = await messageRoute.PATCH(req, { params: Promise.resolve({ id }) });
    return { status: res.status, data: (await res.json()) as Message & { error?: string } };
  };

  it("移出后不再发送给模型，放回后恢复；原文始终保留", async () => {
    const { c } = setup(false);
    await send(c.id, "暗号是蓝色大象");
    await send(c.id, "换个话题，聊聊天气");
    const [secret, reply] = repo.listMessages(c.id);
    expect((await ask(c.id, "继续")).sent).toContain("蓝色大象");

    const res = await setExcluded(secret.id, true);
    expect(res.data.meta.excluded).toBe(true);
    await setExcluded(reply.id, true);
    let r = await ask(c.id, "刚才的暗号是什么？");
    expect(r.sent).not.toContain("蓝色大象");
    expect(r.sent).not.toContain(reply.content);
    expect(r.sent).toContain("换个话题，聊聊天气"); // 其余消息照常发送
    expect(repo.getMessage(secret.id)!.content).toBe("暗号是蓝色大象"); // 原文不动

    expect((await setExcluded(secret.id, false)).data.meta.excluded).toBeUndefined();
    r = await ask(c.id, "现在呢？");
    expect(r.sent).toContain("蓝色大象");
    expect((await setExcluded("no-such-message", true)).status).toBe(400);
  }, 60_000);

  it("移出上下文的消息不参与摘要整理，也不会被自动记住", async () => {
    const { c } = setup();
    await send(c.id, "我叫小林，我的秘密代号是红色长颈鹿。");
    await setExcluded(repo.listMessages(c.id)[0].id, true);
    const chains = service.chains().length;
    await fill(c.id, 10, "之后");
    await settle(c.id);
    const made = service.chains().slice(chains);
    expect(made.length).toBeGreaterThan(0);
    expect(made.some((x) => x.text.includes("红色长颈鹿"))).toBe(false);
    expect(chain.memoryState(repo.getConversation(c.id)!).episodes.some((e) => e.summary.includes("红色长颈鹿"))).toBe(false);
    expect(autoMemories(c).some((x) => x.content.includes("红色长颈鹿"))).toBe(false);
  }, 60_000);
});

describe("从原文重新整理摘要", () => {
  it("改掉或清除摘要后可以按原文重写：调用次数与预告一致，不新增自动记忆，覆盖范围不变", async () => {
    const { c } = await seeded();
    for (const x of autoMemories(c)) repo.deleteMemory(x.id);
    repo.replaceSummary(c.id, "用户手动改写的摘要");
    let state = chain.memoryState(repo.getConversation(c.id)!);
    const seqTo = state.episodes[0].seqTo;
    expect(state.rebuild).toMatchObject({ seqTo });
    expect(state.rebuild!.calls).toBeGreaterThan(0);
    expect(state.rebuild!.tokens).toBeGreaterThan(0);

    let before = service.chains().length;
    let res = await call("POST", c.id, {});
    expect(res.status).toBe(200);
    state = chain.memoryState(repo.getConversation(c.id)!);
    expect(service.chains().length - before).toBe(state.rebuild!.calls);
    expect(state.episodes).toHaveLength(1);
    expect(state.episodes[0].seqTo).toBe(seqTo);
    expect(state.episodes[0].summary).toContain("豆豆"); // 按原文重写，改掉的内容回来了（界面上有说明）
    expect(state.episodes[0].summary).not.toContain("用户手动改写的摘要");
    expect(autoMemories(c)).toEqual([]); // 不抽取事实：删除的记忆不会回来

    // 清除后也能要回摘要
    repo.replaceSummary(c.id, null);
    expect(chain.memoryState(repo.getConversation(c.id)!).rebuild).toMatchObject({ seqTo });
    res = await call("POST", c.id, {});
    expect(res.data).toMatchObject({ clearedTo: null, organizing: false });
    expect((res.data.episodes as { seqTo: number }[]).map((e) => e.seqTo)).toEqual([seqTo]);

    // 已移出上下文的消息不参与：重新整理后摘要里没有它，请求里也没有
    const first = repo.listMessages(c.id)[0];
    repo.updateMessage(first.id, { meta: { ...first.meta, excluded: true } });
    before = service.chains().length;
    await call("POST", c.id, {});
    expect(service.chains().slice(before).some((x) => x.text.includes("豆豆"))).toBe(false);
    expect(chain.memoryState(repo.getConversation(c.id)!).episodes[0].summary).not.toContain("豆豆");
    expect(autoMemories(c)).toEqual([]);
  }, 120_000);

  it("不能整理或中途出问题时保留原来的摘要，并说明原因", async () => {
    // 还没有摘要
    const fresh = setup();
    expect(chain.memoryState(fresh.c).rebuild).toBeNull();
    expect((await call("POST", fresh.c.id, {})).data.error).toMatch(/还没有整理过摘要/);

    const { a, m, c } = await seeded();
    repo.replaceSummary(c.id, "原来的摘要");
    // 模型调用失败
    service.state.chainFails = true;
    let res = await call("POST", c.id, {});
    service.state.chainFails = false;
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/重新整理失败.*原来的摘要保持不变/);
    expect(chain.memoryState(repo.getConversation(c.id)!).episodes.map((e) => e.summary)).toEqual(["原来的摘要"]);

    // 重新整理期间用户又改了摘要：以用户的修改为准
    const sent = service.chains().length;
    service.state.chainDelayMs = 300;
    const pending = call("POST", c.id, {});
    while (service.chains().length === sent) await sleep(5);
    expect(chain.memoryState(repo.getConversation(c.id)!).organizing).toBe(true);
    repo.replaceSummary(c.id, "整理期间用户改的");
    res = await pending;
    service.state.chainDelayMs = 0;
    expect(res.data.error).toMatch(/没有采用/);
    expect(chain.memoryState(repo.getConversation(c.id)!).episodes.map((e) => e.summary)).toEqual(["整理期间用户改的"]);

    // 这个范围内的消息都移出了上下文
    for (const x of repo.listMessages(c.id)) repo.updateMessage(x.id, { meta: { ...x.meta, excluded: true } });
    expect(chain.memoryState(repo.getConversation(c.id)!).rebuild).toBeNull();
    expect((await call("POST", c.id, {})).data.error).toMatch(/都已移出上下文/);

    // 关闭长期记忆的对话
    repo.saveAgent(a.id, parseAgent({ name: a.name, modelConfigId: m.id, persona: "简洁", memory: { auto: false } }));
    repo.updateConversation(c.id, { applyLatestAgent: true });
    expect((await call("POST", c.id, {})).data.error).toMatch(/已关闭长期记忆/);
  }, 120_000);
});

describe("删除的内容不留在数据库文件里", () => {
  /** 数据库文件及其 WAL 的全部字节里是否还能找到这段文字 */
  const onDisk = (text: string) => {
    const dir = process.env.AW_DATA_DIR!;
    const files = fs.readdirSync(dir).filter((f) => f.startsWith("workspace.db"));
    return files.some((f) => fs.readFileSync(path.join(dir, f)).includes(Buffer.from(text)));
  };

  it("删除记忆、修改或清除摘要、删除对话后，原来的文字从数据库文件和 WAL 中抹去", async () => {
    const { a, c } = setup();
    const id = repo.createMemory({ scope: "agent", workspaceId: c.workspaceId, agentId: a.id, content: "擦除标记甲：一次性的记忆内容" });
    repo.appendEpisode({ conversationId: c.id, seqTo: 1, summary: "擦除标记乙：第一版摘要", model: "m", facts: [] });
    await send(c.id, "擦除标记丙：这条消息随对话一起删除");
    for (const mark of ["擦除标记甲", "擦除标记乙", "擦除标记丙"]) expect(onDisk(mark)).toBe(true);

    repo.deleteMemory(id);
    expect(onDisk("擦除标记甲")).toBe(false);
    repo.replaceSummary(c.id, "擦除标记丁：改后的摘要");
    expect(onDisk("擦除标记乙")).toBe(false);
    repo.replaceSummary(c.id, null);
    expect(onDisk("擦除标记丁")).toBe(false);
    repo.deleteConversation(c.id);
    expect(onDisk("擦除标记丙")).toBe(false);
  });
});

describe("后台整理进行中，用户改了主意", () => {
  /** 已有一段摘要，并且又积累了足够的旧内容、下一次整理会真正调用模型 */
  async function pending() {
    const s = await seeded();
    service.state.chainFails = true; // 这期间的整理都失败，旧内容继续积累
    await fill(s.c.id, 9, "积累");
    await settle(s.c.id);
    service.state.chainFails = false;
    return s;
  }
  /** 开始一次较慢的整理，等请求确实发给模型后返回；done 在整理结束时给出结果 */
  async function startSlowOrganize(cid: string) {
    const sent = service.chains().length;
    service.state.chainDelayMs = 300;
    const done = chain.maybeUpdateChain(cid).finally(() => (service.state.chainDelayMs = 0));
    while (service.chains().length === sent) await sleep(5);
    return { done };
  }

  it("整理期间清除了摘要：这次整理的结果作废，不会把刚清除的内容连同旧摘要写回来", async () => {
    const { c } = await pending();
    const memories = autoMemories(c).length;
    const { done } = await startSlowOrganize(c.id);
    expect(chain.memoryState(repo.getConversation(c.id)!).organizing).toBe(true);
    repo.replaceSummary(c.id, null);
    expect(await done).toBe("skipped");
    expect(service.chains().at(-1)!.text).toContain("豆豆"); // 这次整理确实带着旧摘要发出去了
    const state = chain.memoryState(repo.getConversation(c.id)!);
    expect(state.episodes).toEqual([]);
    expect(state.clearedTo).toBeGreaterThan(0);
    expect(autoMemories(c)).toHaveLength(memories);
  }, 60_000);

  it("整理期间修改了摘要：保留用户改后的文字", async () => {
    const { c } = await pending();
    const { done } = await startSlowOrganize(c.id);
    repo.replaceSummary(c.id, "用户改写的摘要");
    expect(await done).toBe("skipped");
    expect(chain.memoryState(repo.getConversation(c.id)!).episodes.map((e) => e.summary)).toEqual(["用户改写的摘要"]);
  }, 60_000);

  it("整理期间关闭了长期记忆并应用到这个对话：不再写入新的摘要和自动记忆", async () => {
    const { a, m, c } = await pending();
    const before = { episodes: repo.listEpisodes(c.id).length, memories: autoMemories(c).length, runs: memoryRuns(c.id) };
    const { done } = await startSlowOrganize(c.id);
    repo.saveAgent(a.id, parseAgent({ name: a.name, modelConfigId: m.id, persona: "简洁", memory: { auto: false } }));
    repo.updateConversation(c.id, { applyLatestAgent: true });
    expect(await done).toBe("skipped");
    expect(repo.listEpisodes(c.id)).toHaveLength(before.episodes);
    expect(autoMemories(c)).toHaveLength(before.memories);
    expect(memoryRuns(c.id)).toBe(before.runs + 1); // 调用已经发生，用量照常记录
  }, 60_000);
});
