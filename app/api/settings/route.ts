import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";
import { isLocale, normalizeLocale } from "@/core/i18n";
import type { ToolsSettings } from "@/core/types";

const ID = /^[0-9a-f-]{36}$/;
const KEYS = ["providerId", "modelConfigId", "assistantId", "step"] as const;

export const POST = handle(async (req) => {
  const b = (await req.json()) as {
    locale?: string;
    onboarded?: boolean;
    onboardingDraft?: Record<string, unknown> | null;
    utilityModelConfigId?: string | null;
    toolsSettings?: ToolsSettings;
  };
  if (b.locale !== undefined && isLocale(b.locale)) {
    repo.setSetting("locale", b.locale);
  }
  if (b.onboarded !== undefined) repo.setSetting("onboarded", b.onboarded ? "1" : "0");
  if (b.onboardingDraft !== undefined) {
    // 引导草稿只保存已创建实体的 ID 与步骤号；不保存密钥或任何表单文本
    const d: Record<string, string | number> = {};
    for (const k of KEYS) {
      const v = b.onboardingDraft?.[k];
      if (k === "step" && typeof v === "number" && v >= 0 && v <= 4) d.step = v;
      else if (typeof v === "string" && ID.test(v)) d[k] = v;
    }
    repo.setSetting("onboardingDraft", b.onboardingDraft === null ? "null" : JSON.stringify(d));
  }
  if (b.utilityModelConfigId !== undefined) {
    repo.setUtilityModelId(b.utilityModelConfigId || null);
  }
  if (b.toolsSettings !== undefined) {
    repo.setToolsSettings(b.toolsSettings);
  }
  return ok({
    ok: true,
    locale: normalizeLocale(repo.getSetting("locale")),
    utilityModelConfigId: repo.getUtilityModelId(),
    toolsSettings: repo.getToolsSettings(),
  });
});
