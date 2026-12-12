import { handle, ok, type Ctx } from "@/server/http";
import { deleteBackup } from "@/server/backup";

export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  deleteBackup(decodeURIComponent(id));
  return ok({ ok: true });
});
