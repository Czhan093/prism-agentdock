import "server-only";
import { buildContext, buildGroupContext, ContextError } from "@/core/context";
import { normalizeLocale, t } from "@/core/i18n";
import { selectRecall } from "@/core/memory-chain";
import { estimateTokens } from "@/core/tokens";
import type { AgentConfig, Conversation, GroupParticipant, Message } from "@/core/types";
import { inputBudget, memoryOn } from "./memory-chain";
import * as repo from "./repo";
import { buildAgentTools } from "./tools";
import { stepBrief } from "@/core/team-plan";

export function availableTools(agent: AgentConfig) {
  const runtime = buildAgentTools(agent);
  const definitions = runtime.map(({ name, description, parameters }) => ({ name, description, parameters }));
  const tokens = definitions.length ? estimateTokens(JSON.stringify(definitions)) : 0;
  return { runtime, definitions, tokens };
}

export function budgetError(need: number, budget: number) {
  return new ContextError(t(normalizeLocale(repo.getSetting("locale")), "context.overLimit", { need, budget }));
}

// Preview and execution use the same snapshot, scope filters and history packing.
export function planContext(conv: Conversation, history: Message[], memoryIds: string[], speaker?: GroupParticipant, instruction?: string, stepIndex?: number) {
  const agent = speaker?.snapshot ?? conv.snapshot;
  const agentId = speaker?.agentId ?? conv.agentId;
  const memories = repo.getMemoriesByIds(memoryIds, conv.workspaceId, agentId);
  const enabled = memoryOn(agent);
  const limit = inputBudget();
  const { definitions, tokens } = availableTools(agent);
  const budget = limit - tokens;
  if (budget <= 0) throw budgetError(tokens, limit);
  const latest = enabled && !speaker ? repo.latestEpisode(conv.id) : null;
  const visible = history.filter(m => !m.meta.excluded && !m.meta.handoff?.excluded);
  const query = speaker
    ? visible.slice(-2).map(m => m.content.slice(0, 200)).join("\n") || conv.groupGoal
    : [history.at(-1)?.content, visible.findLast(m => m.role === "assistant" && m.content)?.content.slice(0, 200)].join("\n");
  const recalled = enabled ? selectRecall(repo.listMemories(conv.workspaceId, agentId), query, speaker
    ? { maxTokens: Math.round(Math.min(500, limit * 0.06)), maxItems: 6 }
    : { maxTokens: Math.round(Math.min(600, limit * 0.08)), maxItems: 8 }) : [];
  const common = { history, memories, recalled, budget, overBudget: (need: number) => budgetError(need + tokens, limit) };
  const english = !normalizeLocale(repo.getSetting("locale")).startsWith("zh");
  const ctx = speaker
    ? buildGroupContext({ ...common, speaker, participants: conv.participants, groupGoal: conv.groupGoal, english,
        instruction: stepIndex === undefined ? instruction : stepBrief(conv, stepIndex, english),
        requiredSteps: stepIndex === undefined ? undefined : conv.teamPlan?.steps.slice(0, stepIndex).map(s => s.key) })
    : buildContext({ ...common, agent, summary: latest ? { text: latest.summary, seqTo: latest.seqTo } : null });
  return { ctx: { ...ctx, budget: limit }, definitions, tokens, enabled };
}
