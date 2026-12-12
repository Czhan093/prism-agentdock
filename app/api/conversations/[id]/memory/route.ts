import * as repo from "@/server/repo";
import { memoryState, rebuildSummary } from "@/server/memory-chain";
import { handle, ok, type Ctx } from "@/server/http";

export const dynamic = "force-dynamic";

function conversation(id: string) {
  const c = repo.getConversation(id);
  if (!c) throw new Error("会话不存在");
  return c;
}

/** 这个对话的长期记忆现状：是否启用、摘要链（较早对话的整理结果，原文仍完整保存）、是否清除过 */
export const GET = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  return ok(memoryState(conversation(id)));
});

/** 修改当前摘要：改后的文字取代整条摘要链，覆盖范围不变；聊天原文不受影响 */
export const PATCH = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const c = conversation(id);
  const b = (await req.json()) as { summary?: string };
  const text = typeof b.summary === "string" ? b.summary.trim() : "";
  if (!text) throw new Error("摘要不能为空；不想保留摘要时请使用“清除摘要”");
  if (text.length > 2000) throw new Error(`摘要最多 2000 字（当前 ${text.length} 字）`);
  if (!memoryState(c).episodes.length) throw new Error("这个对话还没有摘要");
  repo.replaceSummary(id, text);
  return ok(memoryState(c));
});

/** 从原文重新整理摘要（会调用模型；不新增自动记忆）。完成后返回新的现状 */
export const POST = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  const c = conversation(id);
  await rebuildSummary(id);
  return ok(memoryState(c));
});

/** 清除摘要：不删除聊天原文和记忆库条目；已清除的范围之后不会被自动重新整理 */
export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  const c = conversation(id);
  repo.replaceSummary(id, null);
  return ok(memoryState(c));
});
