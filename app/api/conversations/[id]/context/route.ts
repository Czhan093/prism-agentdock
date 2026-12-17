import type { Message } from "@/core/types";
import { planContext } from "@/server/context-plan";
import { planProgress } from "@/core/team-plan";
import { handle, ok, type Ctx } from "@/server/http";
import * as repo from "@/server/repo";

export const dynamic = "force-dynamic";

// A local dry run. No writes, secret access, tool execution or provider requests.
export const POST = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const conv = repo.getConversation(id);
  if (!conv) throw new Error("Conversation unavailable");
  const b = await req.json() as { content?: string; memoryIds?: string[]; speakerId?: string; planId?: string };
  const history = repo.listMessages(id);
  const plan = conv.teamPlan;
  const index = b.planId !== undefined && plan ? planProgress(plan, history) : undefined;
  if (b.planId !== undefined && (!plan || plan.id !== b.planId || index === undefined || !plan.steps[index])) {
    throw new Error(repo.planError("plan.changed"));
  }
  const content = b.content?.trim();
  if (index === undefined && !content) throw new Error("Empty draft");
  const speakerId = index === undefined ? b.speakerId : plan!.steps[index].agentId;
  const speaker = conv.kind === "group" ? conv.participants.find(p => p.agentId === speakerId) : undefined;
  if (conv.kind === "group" && !speaker) throw new Error("Select a group member");
  const draft: Message = {
    id: "draft", role: "user", content: content ?? "", conversationId: id, sequence: (history.at(-1)?.sequence ?? 0) + 1,
    status: "complete", meta: {}, runId: null, createdAt: "",
  };
  const { ctx, definitions, tokens } = index === undefined
    ? planContext(conv, [...history, draft], b.memoryIds ?? [], speaker)
    : planContext(conv, history, [], speaker, undefined, index);
  const agent = speaker?.snapshot ?? conv.snapshot;
  const response = ok({
    agent: agent.name, model: agent.model, system: ctx.system, turns: ctx.turns,
    budget: ctx.budget, estimated: ctx.estimatedInputTokens + tokens,
    tools: definitions, toolTokens: tokens, trimmed: ctx.trimmedCount,
    recalled: ctx.recalledIds?.length ?? 0, summary: !!ctx.usedSummary,
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
});
