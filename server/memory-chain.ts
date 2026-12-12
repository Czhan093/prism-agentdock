import "server-only";
import { chainParams, chainPrompt, dedupeFacts, memoryOn, parseChainResult, planChain, planRebuild, type ConversationMemoryState } from "@/core/memory-chain";
import { requiresKnownApiKey } from "@/core/connection-presets";
import { DEFAULT_INPUT_BUDGET } from "@/core/context";
import { estimateTokens } from "@/core/tokens";
import { settleUsage } from "@/core/usage";
import type { Conversation, ProviderConnection, Usage } from "@/core/types";
import * as repo from "./repo";
import { getSecret } from "./secrets";
import { streamChat } from "./providers";
import { runSemaphore } from "./runs";

/** 输入预算（测试可通过 AW_INPUT_BUDGET 调小以快速触发记忆链） */
export const inputBudget = () => Number(process.env.AW_INPUT_BUDGET) || DEFAULT_INPUT_BUDGET;
export { memoryOn };

// 与进行中的请求一样挂在 globalThis：不同路由的服务端代码可能各有一份模块实例
const g = globalThis as unknown as { __awChainBusy?: Set<string> };
const busy = (g.__awChainBusy ??= new Set<string>());
/** 这个对话的后台整理（或从原文重新整理）是否正在进行 */
export const isOrganizing = (conversationId: string) => busy.has(conversationId);
/** 是否有任意对话正在进行后台记忆整理（恢复备份前需检查） */
export const hasOrganizing = () => busy.size > 0;

/** 从原文重新整理的范围与分批：覆盖到当前摘要（或清除标记）的位置 */
function rebuildChunks(conv: Conversation) {
  const latest = repo.latestEpisode(conv.id);
  if (!latest) return null;
  return { latest, chunks: planRebuild(repo.listMessages(conv.id), latest.seqTo, chainParams(inputBudget()).maxChunkTokens) };
}

/** 对话的长期记忆现状：是否启用（会话快照）、有内容的摘要段、是否清除过、是否正在整理、重新整理的规模 */
export function memoryState(conv: Conversation): ConversationMemoryState {
  const all = repo.listEpisodes(conv.id);
  const latest = all[all.length - 1];
  const plan = rebuildChunks(conv);
  return {
    enabled: memoryOn(conv.snapshot),
    episodes: all.filter((e) => e.summary.trim()),
    clearedTo: latest && !latest.summary.trim() ? latest.seqTo : null,
    organizing: isOrganizing(conv.id),
    rebuild:
      plan && plan.chunks.length
        ? { seqTo: plan.latest.seqTo, calls: plan.chunks.length, tokens: plan.chunks.flat().reduce((n, m) => n + estimateTokens(m.content), 0) }
        : null,
  };
}

/**
 * 解析辅助任务（长期记忆整理 / AI 交接摘要）使用的连接与模型：
 * - 若用户在“设置”中指定了专用辅助模型且可用（已启用且密钥已加载），优先使用它以节省主模型开销；
 * - 否则回退到当前对话快照中的模型。
 */
export function resolveUtilityAccess(conv: Conversation): { provider: ProviderConnection; apiKey: string | null; model: string } | { problem: string } {
  const utilId = repo.getUtilityModelId();
  if (utilId) {
    const m = repo.getModel(utilId);
    if (m && m.enabled) {
      const p = repo.getProvider(m.providerId);
      if (p) {
        const key = p.kind === "mock" ? null : getSecret(p.id);
        if (!requiresKnownApiKey(p) || key) {
          return { provider: p, apiKey: key, model: m.modelId };
        }
      }
    }
  }
  const provider = repo.getProvider(conv.snapshot.providerId);
  if (!provider) return { problem: "这个对话使用的 API 连接已不存在" };
  const apiKey = provider.kind === "mock" ? null : getSecret(provider.id);
  if (requiresKnownApiKey(provider) && !apiKey) return { problem: `「${provider.name}」的 API Key 尚未加载，请先在“模型与 API”中填写` };
  return { provider, apiKey, model: conv.snapshot.model };
}

/** 调用一次模型整理一批消息；用量单独记为 purpose='memory'。失败时抛出错误 */
async function summarize(conv: Conversation, access: { provider: ProviderConnection; apiKey: string | null; model: string }, prevSummary: string | null, chunk: Parameters<typeof chainPrompt>[1]) {
  const { system, turns } = chainPrompt(prevSummary, chunk, conv.snapshot.name);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120_000);
  const held = await runSemaphore().acquire(ctrl.signal);
  let text = "";
  let usage: Usage = { inputTokens: null, outputTokens: null, cachedInputTokens: null, source: "unknown" };
  try {
    usage = await streamChat({
      provider: access.provider, apiKey: access.apiKey, model: access.model, system, turns, temperature: null, maxOutputTokens: 900, signal: ctrl.signal,
      onText: (d) => (text += d),
    });
  } catch (e) {
    repo.recordBackgroundRun({ conversationId: conv.id, model: access.model, purpose: "memory", status: "error", usage: settleUsage(usage, { completed: false, estimatedInput: 0, text }), error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    clearTimeout(timer);
    if (held) runSemaphore().release();
  }
  // 调用已经发生：无论结果是否采用，都记录用量
  repo.recordBackgroundRun({
    conversationId: conv.id, model: access.model, purpose: "memory", status: "complete",
    usage: settleUsage(usage, { completed: true, estimatedInput: 0, text }), error: null,
  });
  return parseChainResult(text);
}

/**
 * 回答完成后在后台检查是否需要整理较早的对话。
 * 只有未整理的旧内容积累到阈值时才调用一次模型；失败或缺少密钥时跳过，下次再试，原始记录不受影响。
 * 整理期间用户关闭了长期记忆，或修改、清除了摘要时，本次结果作废（不写摘要，也不记住事实）。
 */
export async function maybeUpdateChain(conversationId: string): Promise<"skipped" | "updated" | "failed"> {
  if (busy.has(conversationId)) return "skipped";
  busy.add(conversationId);
  try {
    const conv = repo.getConversation(conversationId);
    if (!conv || !memoryOn(conv.snapshot)) return "skipped";
    const access = resolveUtilityAccess(conv);
    if ("problem" in access) return "skipped";

    const latest = repo.latestEpisode(conv.id);
    const chunk = planChain(repo.listMessages(conv.id), latest, chainParams(inputBudget()));
    if (!chunk) return "skipped";

    let result: { summary: string; facts: string[] };
    try {
      result = await summarize(conv, access, latest?.summary ?? null, chunk);
    } catch {
      return "failed";
    }
    if (!result.summary) return "failed";
    // 等待模型期间设定可能已变：对话被删除或已关闭长期记忆时不再写入
    const current = repo.getConversation(conv.id);
    if (!current || !memoryOn(current.snapshot)) return "skipped";
    // 去重时同时比对“不再记住”名单：用户删除并要求不再记住的事实不会被重新记住
    const existing = [...repo.listMemories(conv.workspaceId, conv.agentId), ...repo.listBlockedMemories(conv.workspaceId, conv.agentId)].map((m) => m.content);
    const fresh = dedupeFacts(result.facts, existing);
    const last = chunk[chunk.length - 1];
    const saved = repo.appendEpisode({
      conversationId: conv.id,
      seqTo: last.sequence,
      summary: result.summary,
      model: access.model,
      expectedPrevId: latest?.id ?? null,
      facts: fresh.map((content) => ({ content, agentId: conv.agentId, workspaceId: conv.workspaceId, sourceMessageId: last.id })),
    });
    return saved ? "updated" : "skipped";
  } finally {
    busy.delete(conversationId);
  }
}

/**
 * 用户主动“从原文重新整理”：按聊天原文重写第 1–N 条消息的摘要，替换现有摘要（或清除后的空缺）。
 * - 已移出上下文的消息不参与；之前改掉或清除的内容只要原文还在上下文里，就会重新出现在摘要中。
 * - 不抽取事实：记忆库不会因此新增条目，已删除的记忆不会回来。
 * - 整理期间摘要被改动（修改、清除）时放弃结果。失败时保留原来的摘要。
 */
export async function rebuildSummary(conversationId: string): Promise<void> {
  const conv = repo.getConversation(conversationId);
  if (!conv) throw new Error("会话不存在");
  if (!memoryOn(conv.snapshot)) throw new Error("这个对话已关闭长期记忆，摘要不会被使用；开启后再重新整理");
  if (busy.has(conversationId)) throw new Error("后台正在整理这个对话，请稍后再试");
  const access = resolveUtilityAccess(conv);
  if ("problem" in access) throw new Error(access.problem);
  busy.add(conversationId);
  try {
    const plan = rebuildChunks(conv);
    if (!plan) throw new Error("这个对话还没有整理过摘要，对话变长后会自动整理");
    if (!plan.chunks.length) throw new Error("这个范围内的消息都已移出上下文，没有可整理的原文；不需要摘要时可以直接清除");
    let summary: string | null = null;
    for (const chunk of plan.chunks) {
      try {
        summary = (await summarize(conv, access, summary, chunk)).summary;
      } catch (e) {
        throw new Error(`重新整理失败（${e instanceof Error ? e.message : String(e)}），原来的摘要保持不变`);
      }
      if (!summary) throw new Error("模型没有返回摘要，原来的摘要保持不变");
    }
    if (!repo.replaceSummary(conv.id, summary, { expectedLatestId: plan.latest.id, model: access.model })) throw new Error("重新整理期间摘要被修改或清除，这次的结果没有采用");
  } finally {
    busy.delete(conversationId);
  }
}
