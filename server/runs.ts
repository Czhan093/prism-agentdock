import "server-only";
import { buildContext, buildGroupContext, ContextError } from "@/core/context";
import { requiresKnownApiKey } from "@/core/connection-presets";
import type { AgentConfig, BuiltContext, GroupParticipant, Message, ProviderConnection, ToolCallRecord, Usage } from "@/core/types";
import * as repo from "./repo";
import { tx } from "./db";
import { getSecret } from "./secrets";
import { IncompleteStreamError, streamChat, type ProviderToolCall, type ProviderToolRound } from "./providers";
import { buildAgentTools, executeRuntimeTool } from "./tools";
import { Semaphore } from "@/core/semaphore";
import { settleUsage } from "@/core/usage";
import { selectRecall } from "@/core/memory-chain";
import { inputBudget, maybeUpdateChain, memoryOn } from "./memory-chain";

export type RunEvent =
  | { type: "start"; runId: string; userMessage: Message; assistantMessage: Message; estimatedInputTokens: number; trimmedCount: number }
  | { type: "delta"; runId: string; messageId?: string; text: string }
  | { type: "reasoning"; runId: string; messageId?: string; text: string }
  | { type: "tool_update"; runId: string; messageId: string; toolCalls: ToolCallRecord[] }
  | { type: "done"; runId: string; message: Message }
  | { type: "group_start"; runId: string; userMessage?: Message; total: number }
  | { type: "turn_start"; runId: string; step: number; total: number; speaker: { agentId: string; name: string; color: string }; assistantMessage: Message }
  | { type: "turn_done"; runId: string; step: number; total: number; message: Message }
  | { type: "relay_done"; runId: string; completed: number; total: number; cancelled: boolean };

interface LiveRun {
  ctrl: AbortController;
  listeners: Set<(e: RunEvent) => void>;
}

const MAX_ACTIVE = 3;
const MAX_OUTPUT = 4096;
const MAX_TOOL_ROUNDS = 4;
export const MAX_RELAY_TURNS = 12;

function mergeUsage(acc: Usage, next: Usage): Usage {
  const sum = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  return {
    inputTokens: sum(acc.inputTokens, next.inputTokens),
    outputTokens: sum(acc.outputTokens, next.outputTokens),
    cachedInputTokens: sum(acc.cachedInputTokens, next.cachedInputTokens),
    source: acc.source === "actual" && next.source === "actual" ? "actual" : next.source === "actual" && acc.inputTokens === null ? "actual" : "estimated",
  };
}

/**
 * 执行单次助手回复（含最多 MAX_TOOL_ROUNDS 轮受控工具调用）：
 * - 只向模型暴露该助手在快照中被明确授权、且平台已启用的工具。
 * - 每次工具执行实时通过 tool_update 推送到前端，并随消息持久化。
 */
async function executeModelWithTools(opts: {
  runId: string;
  agent: AgentConfig;
  provider: ProviderConnection;
  apiKey: string | null;
  ctx: BuiltContext;
  assistantMessage: Message;
  signal: AbortSignal;
  emit: (e: RunEvent) => void;
}): Promise<{ text: string; reasoning: string; toolCalls: ToolCallRecord[]; usage: Usage }> {
  const runtimeTools = buildAgentTools(opts.agent);
  const providerTools = runtimeTools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
  const toolRounds: ProviderToolRound[] = [];
  const toolCalls: ToolCallRecord[] = [];

  let fullText = "";
  let reasoning = "";
  let lastFlush = Date.now();
  let totalUsage: Usage = { inputTokens: null, outputTokens: null, cachedInputTokens: null, source: "unknown" };

  const flush = (force = false) => {
    if (!force && Date.now() - lastFlush <= 500) return;
    repo.updateMessage(opts.assistantMessage.id, {
      content: fullText,
      meta: {
        ...opts.assistantMessage.meta,
        ...(reasoning ? { reasoning } : {}),
        ...(toolCalls.length ? { toolCalls } : {}),
      },
    });
    lastFlush = Date.now();
  };

  try {
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    if (opts.signal.aborted) break;
    let roundText = "";
    const pendingCalls: ProviderToolCall[] = [];
    const allowTools = providerTools.length > 0 && round < MAX_TOOL_ROUNDS;

    const u = await streamChat({
      provider: opts.provider,
      apiKey: opts.apiKey,
      model: opts.agent.model,
      system: opts.ctx.system,
      turns: opts.ctx.turns,
      temperature: opts.agent.temperature,
      maxOutputTokens: MAX_OUTPUT,
      signal: opts.signal,
      tools: allowTools ? providerTools : undefined,
      toolRounds: toolRounds.length ? toolRounds : undefined,
      onReasoning: (d) => {
        reasoning += d;
        opts.emit({ type: "reasoning", runId: opts.runId, messageId: opts.assistantMessage.id, text: d });
      },
      onText: (d) => {
        roundText += d;
        fullText += d;
        opts.emit({ type: "delta", runId: opts.runId, messageId: opts.assistantMessage.id, text: d });
        flush(false);
      },
      onToolCall: (c) => pendingCalls.push(c),
    });
    totalUsage = totalUsage.source === "unknown" && totalUsage.inputTokens === null ? u : mergeUsage(totalUsage, u);

    if (!pendingCalls.length || opts.signal.aborted || !allowTools) break;

    const roundResults: { callId: string; name: string; content: string }[] = [];
    for (const c of pendingCalls) {
      if (opts.signal.aborted) break;
      const metaTool = runtimeTools.find((t) => t.name === c.name);
      const rec: ToolCallRecord = {
        id: c.id,
        toolId: metaTool?.toolId ?? c.name,
        name: c.name,
        label: metaTool?.label ?? c.name,
        args: c.arguments,
        result: "",
        ok: true,
        status: "running",
      };
      toolCalls.push(rec);
      opts.emit({ type: "tool_update", runId: opts.runId, messageId: opts.assistantMessage.id, toolCalls: [...toolCalls] });
      flush(true);

      const execRes = await executeRuntimeTool(runtimeTools, c.name, c.arguments, opts.signal);
      rec.result = execRes.result;
      rec.ok = execRes.ok;
      rec.status = execRes.ok ? "done" : "error";
      opts.emit({ type: "tool_update", runId: opts.runId, messageId: opts.assistantMessage.id, toolCalls: [...toolCalls] });
      flush(true);
      roundResults.push({ callId: c.id, name: c.name, content: execRes.result });
    }
    toolRounds.push({ assistantText: roundText, calls: pendingCalls, results: roundResults });
    if (fullText && !fullText.endsWith("\n")) {
      fullText += "\n\n";
      opts.emit({ type: "delta", runId: opts.runId, messageId: opts.assistantMessage.id, text: "\n\n" });
    }
  }
  } catch (e) {
    flush(true);
    throw e;
  }

  return { text: fullText, reasoning, toolCalls, usage: totalUsage };
}
const g = globalThis as unknown as { __awRuns?: Map<string, LiveRun>; __awSem?: Semaphore };
const live = () => (g.__awRuns ??= new Map());
export const runSemaphore = () => (g.__awSem ??= new Semaphore(MAX_ACTIVE));

export class RunError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function resolveProviderAccess(providerId: string, whoLabel?: string): { provider: ProviderConnection; apiKey: string | null } {
  const provider = repo.getProvider(providerId);
  if (!provider) {
    throw new RunError(
      whoLabel
        ? `「${whoLabel}」使用的 API 连接已不存在。请在“助手”中更换模型，然后在对话里应用新设定。`
        : "这个对话使用的 API 连接已不存在。可以在“助手”中给这位助手换一个模型，然后在本对话点“将新设定用于此对话”。"
    );
  }
  const apiKey = provider.kind === "mock" ? null : getSecret(provider.id);
  if (requiresKnownApiKey(provider) && !apiKey) {
    throw new RunError(`「${provider.name}」的密钥只保存在内存中，程序重启后需要重新输入：请到左侧“模型与 API”中填写 API Key`);
  }
  return { provider, apiKey };
}

/** 创建并启动一次执行。执行独立于 HTTP 连接：浏览器断开/切换 Tab 不会取消。 */
export function startRun(opts: { conversationId: string; content: string; clientRequestId: string; memoryIds: string[] }) {
  const conv = repo.getConversation(opts.conversationId);
  if (!conv) throw new RunError("会话不存在", 404);
  if (conv.kind === "group") throw new RunError("协作群聊请使用群聊发送接口", 400);
  const existing = repo.findRun(conv.id, opts.clientRequestId);
  if (existing) throw new RunError("重复提交已忽略", 409);

  const { provider, apiKey } = resolveProviderAccess(conv.snapshot.providerId);

  const memories = repo.getMemoriesByIds(opts.memoryIds, conv.workspaceId, conv.agentId);
  // 记忆链：最新摘要 + 本地自动调用的相关记忆（不额外调用模型）
  const budget = inputBudget();
  const memOn = memoryOn(conv.snapshot);
  const latest = memOn ? repo.latestEpisode(conv.id) : null;
  const prevReply = memOn ? [...repo.listMessages(conv.id)].reverse().find((m) => m.role === "assistant" && m.content && !m.meta.excluded)?.content ?? "" : "";
  const recalled = memOn
    ? selectRecall(repo.listMemories(conv.workspaceId, conv.agentId), `${opts.content}\n${prevReply.slice(0, 200)}`, { maxTokens: Math.round(Math.min(600, budget * 0.08)), maxItems: 8 })
    : [];

  const { runId, userMessage, assistantMessage, ctx } = tx(() => {
    if (repo.hasActiveRun(conv.id)) throw new RunError("这个会话正在生成，请先停止或等待完成", 409);
    const userMessage = repo.insertMessage({ conversationId: conv.id, role: "user", content: opts.content, status: "complete", runId: null, meta: {} });
    let ctx;
    try {
      ctx = buildContext({ agent: conv.snapshot, history: repo.listMessages(conv.id), memories, budget, summary: latest ? { text: latest.summary, seqTo: latest.seqTo } : null, recalled });
    } catch (e) {
      if (e instanceof ContextError) throw new RunError(e.message);
      throw e;
    }
    const runId = repo.createRun({ conversationId: conv.id, clientRequestId: opts.clientRequestId, model: conv.snapshot.model, purpose: "chat", manifest: ctx.manifest });
    const assistantMessage = repo.insertMessage({
      conversationId: conv.id, role: "assistant", content: "", status: "streaming", runId,
      meta: { model: conv.snapshot.model, trimmedCount: ctx.trimmedCount, memoryUsed: memOn ? { recalled: ctx.recalledIds?.length ?? 0, summary: !!ctx.usedSummary } : undefined },
    });
    return { runId, userMessage, assistantMessage, ctx };
  });

  const run: LiveRun = { ctrl: new AbortController(), listeners: new Set() };
  live().set(runId, run);
  const emit = (e: RunEvent) => run.listeners.forEach((l) => l(e));

  void (async () => {
    let text = "";
    let reasoning = "";
    let toolCalls: ToolCallRecord[] = [];
    let usage: Usage = { inputTokens: ctx.estimatedInputTokens, outputTokens: null, cachedInputTokens: null, source: "estimated" };
    let status: Message["status"] = "complete";
    let error: string | null = null;
    let held = false;
    try {
      held = await runSemaphore().acquire(run.ctrl.signal);
      if (held && !run.ctrl.signal.aborted) {
        const res = await executeModelWithTools({
          runId,
          agent: conv.snapshot,
          provider,
          apiKey,
          ctx,
          assistantMessage,
          signal: run.ctrl.signal,
          emit,
        });
        text = res.text;
        reasoning = res.reasoning;
        toolCalls = res.toolCalls;
        usage = res.usage;
        if (usage.source === "unknown") usage = { ...usage, inputTokens: ctx.estimatedInputTokens, source: "estimated" };
      }
      if (run.ctrl.signal.aborted) status = "cancelled";
    } catch (e) {
      const latestMsg = repo.getMessage(assistantMessage.id);
      if (latestMsg) {
        text = latestMsg.content || text;
        reasoning = latestMsg.meta.reasoning || reasoning;
        toolCalls = latestMsg.meta.toolCalls || toolCalls;
      }
      if (run.ctrl.signal.aborted) status = "cancelled";
      else if (e instanceof IncompleteStreamError) {
        status = "interrupted"; // 连接在协议终态前结束：保留部分输出
        error = e.message;
      } else {
        status = "error";
        error = e instanceof Error ? e.message : String(e);
      }
    } finally {
      if (held) runSemaphore().release();
      // 取消或失败时上游可能已计费，用量可能不完整
      usage = settleUsage(usage, { completed: status === "complete", estimatedInput: ctx.estimatedInputTokens, text });
      repo.updateMessage(assistantMessage.id, {
        content: text, status,
        meta: {
          ...assistantMessage.meta,
          usage,
          ...(reasoning ? { reasoning } : {}),
          ...(toolCalls.length ? { toolCalls } : {}),
          ...(error ? { error } : {}),
        },
      });
      repo.finishRun(runId, status, usage, error);
      emit({ type: "done", runId, message: repo.getMessage(assistantMessage.id)! });
      live().delete(runId);
      // 回答正常完成后，在后台检查是否需要整理较早的对话（大多数时候不需要，不产生调用）
      if (status === "complete" && memOn) void maybeUpdateChain(conv.id).catch(() => {});
    }
  })();

  return {
    runId,
    first: { type: "start", runId, userMessage, assistantMessage, estimatedInputTokens: ctx.estimatedInputTokens, trimmedCount: ctx.trimmedCount } as RunEvent,
    subscribe(fn: (e: RunEvent) => void) {
      run.listeners.add(fn);
      return () => run.listeners.delete(fn);
    },
  };
}

/**
 * 协作群聊执行器（用户指导与监督下的多助手接力）：
 * - 可携带一条用户指导消息，也可直接按顺序推进多位助手互相讨论（单次上限 MAX_RELAY_TURNS 轮发言）。
 * - 任何一位成员缺少密钥或连接不存在时在开始前拒绝，不产生半途失败。
 * - 点击“停止/暂停”立刻取消当前发言并终止剩余排队轮次，绝不失控循环。
 */
export function startGroupRelay(opts: {
  conversationId: string;
  clientRequestId: string;
  userMessage?: { content: string; memoryIds?: string[] };
  speakerAgentIds: string[];
  instruction?: string;
}) {
  const conv = repo.getConversation(opts.conversationId);
  if (!conv) throw new RunError("会话不存在", 404);
  if (conv.kind !== "group") throw new RunError("这不是协作群聊", 400);
  if (!conv.participants.length) throw new RunError("这个群聊没有成员", 400);
  const existing = repo.findRun(conv.id, opts.clientRequestId);
  if (existing) throw new RunError("重复提交已忽略", 409);

  if (opts.speakerAgentIds.length > MAX_RELAY_TURNS) {
    throw new RunError(`单次最多连续推进 ${MAX_RELAY_TURNS} 次发言，请分步确认后再继续`);
  }

  const byId = new Map(conv.participants.map((p) => [p.agentId, p]));
  const speakers: GroupParticipant[] = opts.speakerAgentIds.map((aid) => {
    const p = byId.get(aid);
    if (!p) throw new RunError("指定的发言助手不在这个群聊中");
    return p;
  });

  // 启动前先校验全部待发言成员的 API 连接与密钥，避免讲到一半报错
  const accessMap = new Map<string, { provider: ProviderConnection; apiKey: string | null }>();
  for (const sp of speakers) {
    if (!accessMap.has(sp.agentId)) accessMap.set(sp.agentId, resolveProviderAccess(sp.snapshot.providerId, sp.snapshot.name));
  }

  // 仅发用户指导消息、暂不触发任何助手发言（零模型调用）
  if (speakers.length === 0) {
    if (!opts.userMessage?.content.trim()) throw new RunError("请输入指导内容，或选择要发言的助手");
    const userMessage = tx(() => {
      if (repo.hasActiveRun(conv.id)) throw new RunError("群聊正在推进发言，请先暂停或等待完成", 409);
      return repo.insertMessage({ conversationId: conv.id, role: "user", content: opts.userMessage!.content, status: "complete", runId: null, meta: {} });
    });
    return {
      runId: "",
      first: { type: "group_start", runId: "", userMessage, total: 0 } as RunEvent,
      immediateDone: { type: "relay_done", runId: "", completed: 0, total: 0, cancelled: false } as RunEvent,
      subscribe(_fn: (e: RunEvent) => void) {
        return () => {};
      },
    };
  }

  const budget = inputBudget();
  const total = speakers.length;
  const { runId, userMessage } = tx(() => {
    if (repo.hasActiveRun(conv.id)) throw new RunError("群聊正在推进发言，请先暂停或等待完成", 409);
    const userMessage = opts.userMessage?.content.trim()
      ? repo.insertMessage({ conversationId: conv.id, role: "user", content: opts.userMessage.content, status: "complete", runId: null, meta: {} })
      : undefined;
    const runId = repo.createRun({
      conversationId: conv.id,
      clientRequestId: opts.clientRequestId,
      model: total === 1 ? speakers[0].snapshot.model : "group-relay",
      purpose: "group",
      manifest: { speakers: speakers.map((s) => s.snapshot.name) },
    });
    return { runId, userMessage };
  });

  const run: LiveRun = { ctrl: new AbortController(), listeners: new Set() };
  live().set(runId, run);
  const emit = (e: RunEvent) => run.listeners.forEach((l) => l(e));

  void (async () => {
    // 让出微任务，确保调用方先完成 subscribe() 再发出第一轮 turn_start 事件
    await Promise.resolve();
    let completed = 0;
    let finalStatus: Message["status"] = "complete";
    let finalError: string | null = null;
    let singleTurnUsage: Usage | null = null;
    try {
      for (let idx = 0; idx < speakers.length; idx++) {
        if (run.ctrl.signal.aborted) {
          finalStatus = "cancelled";
          break;
        }
        const sp = speakers[idx];
        const step = idx + 1;
        const access = accessMap.get(sp.agentId)!;
        const history = repo.listMessages(conv.id);
        const manualMems = idx === 0 && opts.userMessage?.memoryIds?.length
          ? repo.getMemoriesByIds(opts.userMessage.memoryIds, conv.workspaceId, sp.agentId)
          : [];
        const memOn = memoryOn(sp.snapshot);
        const recentQuery = history
          .slice(-2)
          .map((m) => m.content.slice(0, 200))
          .join("\n");
        const recalled = memOn
          ? selectRecall(repo.listMemories(conv.workspaceId, sp.agentId), recentQuery || conv.groupGoal, { maxTokens: Math.round(Math.min(500, budget * 0.06)), maxItems: 6 })
          : [];

        let ctx;
        try {
          ctx = buildGroupContext({
            speaker: sp,
            participants: conv.participants,
            groupGoal: conv.groupGoal,
            history,
            memories: manualMems,
            recalled,
            budget,
            instruction: opts.instruction,
          });
        } catch (e) {
          finalStatus = "error";
          finalError = e instanceof Error ? e.message : String(e);
          const errMsg = repo.insertMessage({
            conversationId: conv.id,
            role: "assistant",
            content: "",
            status: "error",
            runId,
            meta: {
              model: sp.snapshot.model,
              speaker: { agentId: sp.agentId, name: sp.snapshot.name, color: sp.snapshot.color },
              error: finalError,
            },
          });
          emit({ type: "turn_start", runId, step, total, speaker: { agentId: sp.agentId, name: sp.snapshot.name, color: sp.snapshot.color }, assistantMessage: errMsg });
          emit({ type: "turn_done", runId, step, total, message: errMsg });
          break;
        }

        const speakerInfo = { agentId: sp.agentId, name: sp.snapshot.name, color: sp.snapshot.color };
        const assistantMessage = repo.insertMessage({
          conversationId: conv.id,
          role: "assistant",
          content: "",
          status: "streaming",
          runId,
          meta: {
            model: sp.snapshot.model,
            speaker: speakerInfo,
            trimmedCount: ctx.trimmedCount,
            memoryUsed: memOn ? { recalled: ctx.recalledIds?.length ?? 0, summary: false } : undefined,
          },
        });
        emit({ type: "turn_start", runId, step, total, speaker: speakerInfo, assistantMessage });

        let text = "";
        let reasoning = "";
        let toolCalls: ToolCallRecord[] = [];
        let usage: Usage = { inputTokens: ctx.estimatedInputTokens, outputTokens: null, cachedInputTokens: null, source: "estimated" };
        let status: Message["status"] = "complete";
        let error: string | null = null;
        let held = false;
        try {
          held = await runSemaphore().acquire(run.ctrl.signal);
          if (held && !run.ctrl.signal.aborted) {
            const res = await executeModelWithTools({
              runId,
              agent: sp.snapshot,
              provider: access.provider,
              apiKey: access.apiKey,
              ctx,
              assistantMessage,
              signal: run.ctrl.signal,
              emit,
            });
            text = res.text;
            reasoning = res.reasoning;
            toolCalls = res.toolCalls;
            usage = res.usage;
            if (usage.source === "unknown") usage = { ...usage, inputTokens: ctx.estimatedInputTokens, source: "estimated" };
          }
          if (run.ctrl.signal.aborted) status = "cancelled";
        } catch (e) {
          const latestMsg = repo.getMessage(assistantMessage.id);
          if (latestMsg) {
            text = latestMsg.content || text;
            reasoning = latestMsg.meta.reasoning || reasoning;
            toolCalls = latestMsg.meta.toolCalls || toolCalls;
          }
          if (run.ctrl.signal.aborted) status = "cancelled";
          else if (e instanceof IncompleteStreamError) {
            status = "interrupted";
            error = e.message;
          } else {
            status = "error";
            error = e instanceof Error ? e.message : String(e);
          }
        } finally {
          if (held) runSemaphore().release();
          usage = settleUsage(usage, { completed: status === "complete", estimatedInput: ctx.estimatedInputTokens, text });
          repo.updateMessage(assistantMessage.id, {
            content: text,
            status,
            meta: {
              ...assistantMessage.meta,
              usage,
              ...(reasoning ? { reasoning } : {}),
              ...(toolCalls.length ? { toolCalls } : {}),
              ...(error ? { error } : {}),
            },
          });
          // 单轮直接挂在父 Run 上；多轮接力按每次发言单独记录模型用量（父 Run usage 留空避免重复统计）
          if (total === 1) singleTurnUsage = usage;
          else repo.recordBackgroundRun({ conversationId: conv.id, model: sp.snapshot.model, purpose: "group-turn", status, usage, error });
          emit({ type: "turn_done", runId, step, total, message: repo.getMessage(assistantMessage.id)! });
        }

        if (status === "complete") {
          completed++;
        } else {
          finalStatus = status;
          finalError = error;
          break;
        }
      }
    } finally {
      repo.finishRun(runId, finalStatus, total === 1 ? singleTurnUsage : null, finalError);
      emit({ type: "relay_done", runId, completed, total, cancelled: finalStatus === "cancelled" });
      live().delete(runId);
    }
  })();

  return {
    runId,
    first: { type: "group_start", runId, userMessage, total } as RunEvent,
    subscribe(fn: (e: RunEvent) => void) {
      run.listeners.add(fn);
      return () => run.listeners.delete(fn);
    },
  };
}

export function cancelRun(runId: string): boolean {
  const r = live().get(runId);
  if (!r) return false;
  r.ctrl.abort();
  return true;
}
