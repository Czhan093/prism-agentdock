import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handle(() => ok(repo.listGroupTemplates()));

export const POST = handle(async (req) => {
  const b = (await req.json()) as { name: string; goal?: string; agentIds: string[] };
  return ok(repo.saveGroupTemplate(null, b));
});
