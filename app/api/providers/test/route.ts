import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";
import { testConnection } from "@/server/providers";
import { getSecret } from "@/server/secrets";

export const POST = handle(async (req) => {
  const b = (await req.json()) as { providerId: string; model: string };
  const p = repo.getProvider(b.providerId);
  if (!p) throw new Error("连接不存在");
  if (!b.model?.trim()) throw new Error("请填写模型");
  const reply = await testConnection(p, getSecret(p.id), b.model.trim());
  return ok({ ok: true, reply });
});
