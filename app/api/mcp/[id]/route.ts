import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";

export const PUT = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const b = (await req.json()) as { name: string; transport: "http" | "stdio"; url?: string; command?: string; args?: string[]; enabled?: boolean };
  return ok(repo.saveMcpServer(id, b));
});

export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  repo.deleteMcpServer(id);
  return ok({ ok: true });
});
