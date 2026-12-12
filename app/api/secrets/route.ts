import { handle, ok } from "@/server/http";
import { clearAllRemembered, ensureSecretsLoaded, rememberedCount, vaultAvailable } from "@/server/secrets";

export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  await ensureSecretsLoaded();
  return ok({ vaultAvailable: vaultAvailable(), rememberedCount: rememberedCount() });
});

/** 清除全部系统加密记住的密钥（?clearMemory=1 可同时清除本次内存中的密钥） */
export const DELETE = handle(async (req) => {
  await ensureSecretsLoaded();
  const clearMemory = new URL(req.url).searchParams.get("clearMemory") === "1";
  await clearAllRemembered(clearMemory);
  return ok({ ok: true, rememberedCount: 0 });
});
