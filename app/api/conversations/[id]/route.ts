import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";

export const GET = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  const c = repo.getConversation(id);
  if (!c) throw new Error("会话不存在");
  return ok({ conversation: c, messages: repo.listMessages(id) });
});
export const PATCH = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const b = (await req.json()) as Parameters<typeof repo.updateConversation>[1];
  return ok(
    repo.updateConversation(id, {
      title: b.title?.trim().slice(0, 60) || undefined,
      isOpen: b.isOpen,
      applyLatestAgent: b.applyLatestAgent,
      groupGoal: b.groupGoal,
      steps: b.steps,
      planId: b.planId,
      restart: b.restart,
      participantAgentIds: b.participantAgentIds,
    })
  );
});
export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  repo.deleteConversation(id);
  return ok({ ok: true });
});
