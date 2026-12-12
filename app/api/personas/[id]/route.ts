import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";

export const PUT = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const b = (await req.json()) as { name: string; text: string };
  return ok(repo.savePersona(id, { name: b.name ?? "", text: b.text ?? "" }));
});
export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  repo.deletePersona(id);
  return ok({ ok: true });
});
