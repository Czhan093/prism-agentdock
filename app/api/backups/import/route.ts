import { handle, ok } from "@/server/http";
import { importBackup } from "@/server/backup";

const MAX = 1024 * 1024 * 1024; // 1 GB

/** 导入备份文件（请求体为文件原始内容）。只做检查和保存，不会自动恢复。 */
export const POST = handle(async (req) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX) throw new Error("文件超过 1 GB，无法导入");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX) throw new Error("文件超过 1 GB，无法导入");
  return ok(importBackup(bytes));
});
