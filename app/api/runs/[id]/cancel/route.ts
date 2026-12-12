import { handle, ok, type Ctx } from "@/server/http";
import { cancelRun } from "@/server/runs";

export const POST = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  return ok({ cancelled: cancelRun(id) });
});
