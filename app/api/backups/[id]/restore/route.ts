import { handle, ok, type Ctx } from "@/server/http";
import { restoreBackup } from "@/server/backup";

export const POST = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  return ok(restoreBackup(decodeURIComponent(id)));
});
