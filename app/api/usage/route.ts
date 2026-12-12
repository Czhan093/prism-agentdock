import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";
export const GET = handle(() => ok(repo.usageSummary()));
