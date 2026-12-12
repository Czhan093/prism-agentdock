import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";
import type { ParamSupport } from "@/core/types";

const SUPPORT: ParamSupport[] = ["supported", "unsupported", "unknown"];

export const POST = handle(async (req) => {
  const b = (await req.json()) as { providerId: string; modelId: string; displayName?: string; temperature?: ParamSupport };
  const r = repo.createModel({
    providerId: b.providerId, modelId: b.modelId ?? "", displayName: b.displayName,
    params: { temperature: SUPPORT.includes(b.temperature as ParamSupport) ? b.temperature : "unknown" },
  });
  return ok(r);
});
