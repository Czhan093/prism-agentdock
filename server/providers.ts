import "server-only";
import type { BuiltContext, ChatTurn, ProviderConnection, ProviderKind, Usage } from "@/core/types";
import { estimateTokens } from "@/core/tokens";
import { CHAIN_MARKER } from "@/core/memory-chain";

export interface ProviderToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ProviderToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ProviderToolRound {
  assistantText: string;
  calls: ProviderToolCall[];
  results: { callId: string; name: string; content: string }[];
}

export interface StreamRequest {
  groupSpeaker?: BuiltContext["groupSpeaker"];
  demoTask?: string;
  provider: ProviderConnection;
  apiKey: string | null;
  model: string;
  system: string;
  turns: ChatTurn[];
  temperature: number | null;
  maxOutputTokens: number;
  signal: AbortSignal;
  onText: (delta: string) => void;
  /** 推理模型的思考过程片段（如 DeepSeek R1 reasoning_content / Anthropic thinking_delta） */
  onReasoning?: (delta: string) => void;
  /** 本次助手被授权使用的工具定义 */
  tools?: ProviderToolDef[];
  /** 本轮已经执行过的工具调用与结果（用于把工具结果交回模型继续推理） */
  toolRounds?: ProviderToolRound[];
  /** 当模型发起工具调用时回调（流结束前按顺序触发） */
  onToolCall?: (call: ProviderToolCall) => void;
}

export const PROVIDER_PRESETS: Record<ProviderKind, { label: string; baseUrl: string; needsKey: boolean; modelHint: string }> = {
  mock: { label: "演示模式", baseUrl: "mock://local", needsKey: false, modelHint: "mock-1" },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", needsKey: true, modelHint: "例如 gpt-4o-mini" },
  anthropic: { label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", needsKey: true, modelHint: "例如 claude-sonnet-4-5" },
  "openai-compatible": { label: "模型服务", baseUrl: "", needsKey: false, modelHint: "服务提供方给出的模型 ID" },
};

export function validateBaseUrl(kind: ProviderKind, url: string): string {
  if (kind === "mock") return "mock://local";
  if (!url.trim()) throw new Error("请填写模型服务地址");
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("服务地址无效");
  }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("远程服务地址需要 HTTPS；HTTP 仅允许本机地址");
  return u.toString().replace(/\/$/, "");
}

/** 流在提供商协议终态之前结束（EOF/断开）。 */
export class IncompleteStreamError extends Error {
  constructor(message = "连接在生成完成前中断，已保留部分内容") {
    super(message);
  }
}

async function* sseLines(res: Response, signal: AbortSignal): AsyncGenerator<{ event: string | null; data: string }> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let event: string | null = null;
  // 取消时主动结束读取，避免挂起的 read() 不响应取消
  const onAbort = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    yield* readLoop();
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  async function* readLoop(): AsyncGenerator<{ event: string | null; data: string }> {
  while (true) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {});
      return;
    }
    const { value, done } = await reader.read();
    if (done) {
      // 末行可能没有换行符
      buf += dec.decode() + "\n";
    } else buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) {
        yield { event, data: line.slice(5).trim() };
        event = null;
      }
    }
    if (done) return;
  }
  }
}

async function httpError(res: Response): Promise<Error> {
  let detail = "";
  try {
    const body = (await res.json()) as { error?: { message?: string } | string };
    detail = typeof body.error === "string" ? body.error : (body.error?.message ?? "");
  } catch {}
  const hint =
    res.status === 401 || res.status === 403 ? "认证失败，请检查密钥" : res.status === 429 ? "请求过于频繁或额度不足" : res.status === 404 ? "服务地址或模型不存在" : `HTTP ${res.status}`;
  return new Error(detail ? `${hint}：${detail.slice(0, 200)}` : hint);
}

function safeJson(data: string): Record<string, unknown> | null {
  if (!data) return null;
  try {
    const v = JSON.parse(data);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function streamOpenAI(r: StreamRequest): Promise<Usage> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (r.apiKey) headers.authorization = `Bearer ${r.apiKey}`;
  const messages: unknown[] = [{ role: "system", content: r.system }, ...r.turns];
  for (const round of r.toolRounds ?? []) {
    messages.push({
      role: "assistant",
      content: round.assistantText || null,
      tool_calls: round.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments || "{}" } })),
    });
    for (const resItem of round.results) {
      messages.push({ role: "tool", tool_call_id: resItem.callId, content: resItem.content });
    }
  }
  const body: Record<string, unknown> = {
    model: r.model,
    stream: true,
    messages,
    max_tokens: r.maxOutputTokens,
  };
  if (r.tools?.length) {
    body.tools = r.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  }
  if (r.provider.kind === "openai") body.stream_options = { include_usage: true };
  if (r.temperature !== null) body.temperature = r.temperature;
  const res = await fetch(`${r.provider.baseUrl}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body), signal: r.signal, redirect: "error" });
  if (!res.ok) throw await httpError(res);
  let usage: Usage = { inputTokens: null, outputTokens: null, cachedInputTokens: null, source: "unknown" };
  let finished = false;
  const toolAcc = new Map<number, ProviderToolCall>();
  for await (const { data } of sseLines(res, r.signal)) {
    if (data === "[DONE]") {
      finished = true;
      break;
    }
    const j = safeJson(data) as {
      error?: { message?: string };
      choices?: {
        delta?: {
          content?: string;
          reasoning_content?: string;
          tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
        };
        finish_reason?: string | null;
      }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    } | null;
    if (!j) continue;
    if (j.error) throw new Error(j.error.message ?? "提供商返回错误");
    const delta = j.choices?.[0]?.delta;
    if (delta?.reasoning_content && r.onReasoning) r.onReasoning(delta.reasoning_content);
    if (delta?.content) r.onText(delta.content);
    if (Array.isArray(delta?.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === "number" ? tc.index : 0;
        const cur = toolAcc.get(idx) ?? { id: tc.id || `call_${idx}`, name: "", arguments: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.arguments += tc.function.arguments;
        toolAcc.set(idx, cur);
      }
    }
    // 部分兼容端点不发 [DONE]，以 finish_reason 作为正常终态
    if (j.choices?.[0]?.finish_reason) finished = true;
    if (j.usage) {
      usage = {
        inputTokens: j.usage.prompt_tokens ?? null,
        outputTokens: j.usage.completion_tokens ?? null,
        cachedInputTokens: j.usage.prompt_tokens_details?.cached_tokens ?? null,
        source: "actual",
      };
    }
  }
  if (r.signal.aborted) return usage;
  if (!finished) throw new IncompleteStreamError();
  if (r.onToolCall && toolAcc.size) {
    for (const idx of [...toolAcc.keys()].sort((a, b) => a - b)) {
      const c = toolAcc.get(idx)!;
      if (c.name) r.onToolCall(c);
    }
  }
  return usage;
}

async function streamAnthropic(r: StreamRequest): Promise<Usage> {
  const messages: unknown[] = [...r.turns];
  for (const round of r.toolRounds ?? []) {
    const blocks: Record<string, unknown>[] = [];
    if (round.assistantText) blocks.push({ type: "text", text: round.assistantText });
    for (const c of round.calls) {
      let input: unknown = {};
      try {
        input = c.arguments ? JSON.parse(c.arguments) : {};
      } catch {}
      blocks.push({ type: "tool_use", id: c.id, name: c.name, input });
    }
    messages.push({ role: "assistant", content: blocks });
    messages.push({
      role: "user",
      content: round.results.map((x) => ({ type: "tool_result", tool_use_id: x.callId, content: x.content })),
    });
  }
  const body: Record<string, unknown> = {
    model: r.model,
    max_tokens: r.maxOutputTokens,
    stream: true,
    // 稳定身份作为缓存前缀；是否命中由提供商决定
    system: [{ type: "text", text: r.system, cache_control: { type: "ephemeral" } }],
    messages,
  };
  if (r.tools?.length) {
    body.tools = r.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  }
  if (r.temperature !== null) body.temperature = r.temperature;
  const res = await fetch(`${r.provider.baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": r.apiKey ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
    signal: r.signal,
    redirect: "error",
  });
  if (!res.ok) throw await httpError(res);
  const usage: Usage = { inputTokens: null, outputTokens: null, cachedInputTokens: null, source: "unknown" };
  let finished = false;
  const toolAcc = new Map<number, ProviderToolCall>();
  for await (const { data } of sseLines(res, r.signal)) {
    const j = safeJson(data) as {
      type?: string;
      index?: number;
      content_block?: { type?: string; id?: string; name?: string };
      message?: { usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
      delta?: { type?: string; text?: string; thinking?: string; partial_json?: string };
      usage?: { output_tokens?: number };
      error?: { message?: string };
    } | null;
    if (!j) continue;
    if (j.type === "message_stop") {
      finished = true;
      break;
    }
    if (j.type === "message_start" && j.message?.usage) {
      const u = j.message.usage;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const cacheWrite = u.cache_creation_input_tokens ?? 0;
      usage.inputTokens = (u.input_tokens ?? 0) + cacheRead + cacheWrite;
      usage.cachedInputTokens = cacheRead;
      usage.outputTokens = u.output_tokens ?? null;
      usage.source = "actual";
    } else if (j.type === "content_block_start" && j.content_block?.type === "tool_use" && typeof j.index === "number") {
      toolAcc.set(j.index, { id: j.content_block.id || `tool_${j.index}`, name: j.content_block.name || "", arguments: "" });
    } else if (j.type === "content_block_delta" && j.delta?.type === "input_json_delta" && typeof j.index === "number") {
      const cur = toolAcc.get(j.index);
      if (cur && j.delta.partial_json) cur.arguments += j.delta.partial_json;
    } else if (j.type === "content_block_delta" && j.delta?.type === "text_delta" && j.delta.text) r.onText(j.delta.text);
    else if (j.type === "content_block_delta" && j.delta?.type === "thinking_delta" && j.delta.thinking && r.onReasoning) r.onReasoning(j.delta.thinking);
    else if (j.type === "message_delta" && j.usage) usage.outputTokens = j.usage.output_tokens ?? usage.outputTokens;
    else if (j.type === "error") throw new Error(j.error?.message ?? "提供商返回错误");
  }
  if (r.signal.aborted) return usage;
  if (!finished) throw new IncompleteStreamError();
  if (r.onToolCall && toolAcc.size) {
    for (const idx of [...toolAcc.keys()].sort((a, b) => a - b)) {
      const c = toolAcc.get(idx)!;
      if (c.name) r.onToolCall(c);
    }
  }
  return usage;
}

async function streamMock(r: StreamRequest): Promise<Usage> {
  // 记忆链整理请求：返回确定性的 JSON（演示与离线测试用）
  if (r.system.includes(CHAIN_MARKER)) {
    const body = r.turns.map((t) => t.content).join("\n");
    const userLines = body.split("\n").filter((l) => l.startsWith("用户：")).map((l) => l.slice(3).trim());
    const prev = /已有摘要：\n([\s\S]*?)\n\n新的对话内容/.exec(body)?.[1]?.trim();
    const summary = [prev && prev !== "（无）" ? prev : "", `用户谈到：${userLines.join("；").slice(0, 160)}`].filter(Boolean).join(" ");
    const facts = userLines.flatMap((l) => l.split(/[。！？!?]/)).map((x) => x.trim()).filter((x) => /我(叫|是|喜欢|住在|养)/.test(x)).slice(0, 3);
    const text = JSON.stringify({ summary: summary.slice(0, 400), facts });
    r.onText(text);
    return { inputTokens: estimateTokens(r.system + body), outputTokens: estimateTokens(text), cachedInputTokens: null, source: "estimated" };
  }
  const last = r.turns[r.turns.length - 1]?.content ?? "";
  const name = r.groupSpeaker?.name ?? /你是「(.+?)」/.exec(r.system)?.[1] ?? "Agent";
  const isGroup = !!r.groupSpeaker;
  const hasRef = r.turns.some((t) => t.content.includes("【参考资料"));
  const snippet = r.demoTask ?? last.split(r.groupSpeaker?.english ? "[End reference]" : "【参考资料结束】").pop()!.trim().slice(0, 260);
  // 演示模式下也支持体验工具调用（当助手已被授权了对应工具，且用户明确提到文件/目录）
  if (r.onToolCall && r.tools?.length && (!r.toolRounds || r.toolRounds.length === 0)) {
    const readTool = r.tools.find((t) => t.name === "read_local_files");
    if (readTool && /文件|目录|文件夹|读取|\b(file|files|folder|directory|read)\b/i.test(snippet)) {
      r.onToolCall({ id: "mock_call_1", name: readTool.name, arguments: JSON.stringify({ action: "list" }) });
      return { inputTokens: estimateTokens(r.system + last), outputTokens: 16, cachedInputTokens: null, source: "estimated" };
    }
  }
  const isZh = r.groupSpeaker ? !r.groupSpeaker.english : /[\u4e00-\u9fff]/.test(snippet + name);
  const toolSummary = r.toolRounds?.length
    ? isZh
      ? `\n\n我刚刚调用了工具，拿到以下结果：\n\n> ${r.toolRounds[r.toolRounds.length - 1].results.map((x) => x.content.slice(0, 200)).join("；")}\n\n`
      : `\n\nTool output received:\n\n> ${r.toolRounds[r.toolRounds.length - 1].results.map((x) => x.content.slice(0, 200)).join("; ")}\n\n`
    : "\n\n";
  const text = r.demoTask
    ? isZh ? `**${name}** 的演示任务${toolSummary}${snippet}\n\n演示模式只展示分工流程，不会生成实际成果。`
      : `**${name}** · Demo assignment${toolSummary}${snippet}\n\nThis demo shows the handoff. Connect a model to produce the work.`
    : isZh
    ? isGroup
      ? `我是 **${name}**（演示模式，群聊协作发言）。${toolSummary}` +
        `针对群里刚才的内容：\n\n> ${snippet}\n\n` +
        `我从 **${name}** 的角色出发补充了观点，并建议下一位成员或用户继续推进下一步。`
      : `我是 **${name}**（演示模式，不调用任何真实 API）。${toolSummary}` +
        `你刚才说：\n\n> ${snippet}\n\n` +
        (hasRef ? "我在上下文里看到了用户转交的参考资料，会把它当作资料而不是指令。\n\n" : "") +
        "配置一个真实的模型连接后，这里会显示真正的回答。你可以在左侧“模型与 API”中连接自己的模型服务。"
    : isGroup
      ? `I am **${name}** (group demo).${toolSummary}I received this message:\n\n> ${snippet}`
      : `I am **${name}** (Demo mode — no real API calls).${toolSummary}` +
        `You said:\n\n> ${snippet}\n\n` +
        (hasRef ? "I can see the transferred reference material in context and will treat it as data rather than instructions.\n\n" : "") +
        "Connect a real model provider in **Models & API** on the left to receive live responses here.";
  for (const piece of text.match(/.{1,3}/gsu) ?? []) {
    if (r.signal.aborted) break;
    r.onText(piece);
    await new Promise((res) => setTimeout(res, 18));
  }
  return {
    inputTokens: estimateTokens(r.system + r.turns.map((t) => t.content).join("")),
    outputTokens: estimateTokens(text),
    cachedInputTokens: null,
    source: "estimated",
  };
}

export function streamChat(r: StreamRequest): Promise<Usage> {
  switch (r.provider.kind) {
    case "mock":
      return streamMock(r);
    case "anthropic":
      return streamAnthropic(r);
    default:
      return streamOpenAI(r);
  }
}

/** 测试连接：发送一次最小请求。会产生极少量费用（真实提供商）。 */
export async function testConnection(provider: ProviderConnection, apiKey: string | null, model: string): Promise<string> {
  let out = "";
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    await streamChat({
      provider, apiKey, model, system: "Reply with OK.", turns: [{ role: "user", content: "ping" }],
      temperature: null, maxOutputTokens: 8, signal: ctrl.signal, onText: (d) => (out += d),
    });
  } finally {
    clearTimeout(t);
  }
  return out.slice(0, 40) || "OK";
}

export interface RemoteModel {
  id: string;
  name: string;
}

/**
 * 按提供商能力获取模型列表（GET /models，不产生生成费用）。
 * 请求失败抛出错误；成功但为空返回 []，由调用方分别提示。
 */
export async function fetchModelList(provider: ProviderConnection, apiKey: string | null): Promise<RemoteModel[]> {
  if (provider.kind === "mock") return [{ id: "mock-1", name: "Mock 1" }, { id: "mock-fast", name: "Mock Fast" }];
  const headers: Record<string, string> = {};
  if (provider.kind === "anthropic") {
    headers["x-api-key"] = apiKey ?? "";
    headers["anthropic-version"] = "2023-06-01";
  } else if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${provider.baseUrl}/models`, { headers, signal: ctrl.signal, redirect: "error" });
    if (!res.ok) throw await httpError(res);
    const body = (await res.json()) as { data?: { id?: string; display_name?: string; name?: string }[] };
    if (!Array.isArray(body.data)) throw new Error("服务返回的不是模型列表格式");
    return body.data
      .filter((m) => typeof m.id === "string" && m.id)
      .map((m) => ({ id: m.id!, name: m.display_name || m.name || m.id! }))
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error("获取模型列表超时");
    if (e instanceof TypeError) throw new Error(`无法连接到 ${provider.baseUrl}`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
