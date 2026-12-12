import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handle(() => ok(repo.listMcpServers()));

export const POST = handle(async (req) => {
  const b = (await req.json()) as { name: string; transport: "http" | "stdio"; url?: string; command?: string; args?: string[]; enabled?: boolean };
  return ok(repo.saveMcpServer(null, b));
});
