import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

/** 投递交接：只创建目标会话里的资料卡，不调用目标模型。新建目标与投递在同一事务内且幂等。 */
export const POST = handle(async (req) => {
  const b = (await req.json()) as {
    idempotencyKey: string; sourceConversationId: string; sourceMessageIds: string[]; task?: string; content: string;
    targetConversationId?: string; newTab?: { agentId: string; title?: string };
  };
  if (!b.idempotencyKey) throw new Error("缺少幂等键");
  const r = repo.deliverHandoff({
    idempotencyKey: b.idempotencyKey,
    sourceConversationId: b.sourceConversationId,
    targetConversationId: b.targetConversationId || undefined,
    newTab: b.targetConversationId ? undefined : b.newTab,
    sourceMessageIds: b.sourceMessageIds ?? [],
    task: (b.task ?? "").slice(0, 500),
    content: (b.content ?? "").slice(0, 60000),
  });
  return ok({ ...r, conversation: repo.getConversation(r.targetConversationId) });
});
