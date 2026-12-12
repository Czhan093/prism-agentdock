import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";
import { validateBaseUrl, PROVIDER_PRESETS } from "@/server/providers";
import { saveSecret } from "@/server/secrets";
import type { ProviderKind } from "@/core/types";

export const POST = handle(async (req) => {
  const b = (await req.json()) as { kind: ProviderKind; name?: string; baseUrl?: string; apiKey?: string; remember?: boolean };
  const preset = PROVIDER_PRESETS[b.kind];
  if (!preset) throw new Error("不支持的连接类型");
  const baseUrl = validateBaseUrl(b.kind, b.baseUrl || preset.baseUrl);
  if (preset.needsKey && !b.apiKey?.trim()) throw new Error("请填写 API Key");
  const p = repo.createProvider({ kind: b.kind, name: b.name?.trim() || preset.label, baseUrl });
  if (b.apiKey?.trim()) await saveSecret(p.id, b.apiKey.trim(), b.remember);
  return ok(repo.getProvider(p.id));
});
