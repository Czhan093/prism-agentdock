import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

export const POST = handle(async (req) => {
  const b = (await req.json()) as { kind?: "direct" | "group"; agentId?: string; agentIds?: string[]; title?: string; groupGoal?: string; steps?: import("@/core/types").TeamStep[] };
  if (b.kind === "group") {
    return ok(repo.createGroupConversation({ title: b.title, groupGoal: b.groupGoal, agentIds: b.agentIds ?? [], steps: b.steps }));
  }
  const a = b.agentId ? repo.getAgent(b.agentId) : null;
  if (!a) throw new Error("请选择 Agent");
  return ok(repo.createConversation(a.id, b.title?.trim().slice(0, 60) || a.name));
});
