import type { Usage } from "./types";
import { estimateTokens } from "./tokens";

/**
 * 请求结束时确定最终用量记录：
 * - 提供商返回了实际值：原样保留（缺失值补本地估算后，整轮标为 estimated）。
 * - 正常完成但提供商没返回：按上下文与生成文字估算，标“estimated”。
 * - 被停止、中断或出错且已有生成文字：同样估算，标“estimated”（界面显示“估算”，不是账单）。
 * - 没有生成任何文字的失败：标“unknown”，因为无法判断提供商是否计费；不当作 0。
 */
export function settleUsage(usage: Usage, opts: { completed: boolean; estimatedInput: number; text: string }): Usage {
  const outEstimate = opts.text ? estimateTokens(opts.text) : null;
  if (usage.source === "actual" && usage.inputTokens !== null && usage.outputTokens !== null) return usage;
  if (usage.inputTokens !== null && usage.outputTokens !== null && usage.source === "estimated") return usage;
  if (opts.completed || opts.text) {
    return { inputTokens: usage.inputTokens ?? opts.estimatedInput, outputTokens: usage.outputTokens ?? outEstimate ?? 0, cachedInputTokens: usage.cachedInputTokens, source: "estimated" };
  }
  return { ...usage, inputTokens: usage.inputTokens ?? opts.estimatedInput, outputTokens: null, source: "unknown" };
}
