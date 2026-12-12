import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";

export const PATCH = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  repo.updateMemory(id, (await req.json()) as { content?: string; pinned?: boolean });
  return ok({ ok: true });
});
/** 删除记忆。?block=1：删除并加入“不再记住”名单（文字留在本机用于比对）；对名单里的条目普通删除即移出名单并抹去文字 */
export const DELETE = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  repo.deleteMemory(id, { block: new URL(req.url).searchParams.get("block") === "1" });
  return ok({ ok: true });
});
