import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";
import { parseAgent } from "@/server/validate";

export const POST = handle(async (req) => ok(repo.saveAgent(null, parseAgent(await req.json()))));
