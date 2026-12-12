import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";

/**
 * 切换一条消息是否进入上下文（只改标记，原文不动，可随时放回）。
 * 资料卡沿用 handoff.excluded；普通的用户消息和回答用 meta.excluded：移出后不发送给模型，也不参与摘要整理。
 */
export const PATCH = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const b = (await req.json()) as { excluded?: boolean };
  const m = repo.getMessage(id);
  if (!m) throw new Error("消息不存在");
  if (m.role === "handoff") {
    if (!m.meta.handoff) throw new Error("资料卡数据不完整");
    repo.updateMessage(id, { meta: { ...m.meta, handoff: { ...m.meta.handoff, excluded: !!b.excluded } } });
  } else {
    if (m.status === "streaming") throw new Error("这条回答还在生成，完成或停止后再操作");
    const { excluded: _was, ...meta } = m.meta;
    repo.updateMessage(id, { meta: b.excluded ? { ...meta, excluded: true } : meta });
  }
  return ok(repo.getMessage(id));
});
