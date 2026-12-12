import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";

const MAX_DRAFT = 200_000;

/** 保存某个会话的未发送草稿。rev 必须递增，旧请求晚到不会覆盖新内容。 */
export const PUT = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const b = (await req.json()) as { text?: unknown; memoryIds?: unknown; rev?: unknown };
  const text = typeof b.text === "string" ? b.text : "";
  if (text.length > MAX_DRAFT) throw new Error("草稿过长，未保存");
  const memoryIds = Array.isArray(b.memoryIds) ? b.memoryIds.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  const rev = Number(b.rev);
  if (!Number.isSafeInteger(rev) || rev <= 0) throw new Error("草稿版本无效");
  return ok(repo.putDraft(id, { text, memoryIds, rev }));
});
