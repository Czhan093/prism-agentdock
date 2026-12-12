import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";

export const PUT = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const b = (await req.json()) as { name: string; goal?: string; agentIds: string[] };
  return ok(repo.saveGroupTemplate(id, b));
});

export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  repo.deleteGroupTemplate(id);
  return ok({ ok: true });
});
