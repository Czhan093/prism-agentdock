import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";
import type { ParamSupport } from "@/core/types";

const SUPPORT: ParamSupport[] = ["supported", "unsupported", "unknown"];

export const PATCH = handle(async (req, { params }: Ctx) => {
  const { id } = await params;
  const b = (await req.json()) as { displayName?: string; enabled?: boolean; temperature?: ParamSupport; modelId?: string };
  if (b.temperature !== undefined && !SUPPORT.includes(b.temperature)) throw new Error("参数状态无效");
  return ok(repo.updateModel(id, { modelId: b.modelId, displayName: b.displayName, enabled: b.enabled, params: b.temperature ? { temperature: b.temperature } : undefined }));
});
