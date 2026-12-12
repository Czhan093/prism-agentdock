import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";
import { parseAgent } from "@/server/validate";

export const PUT = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  return ok(repo.saveAgent(id, parseAgent(await req.json())));
});
export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  repo.deleteAgent(id);
  return ok({ ok: true });
});
