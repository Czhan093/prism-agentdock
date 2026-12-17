import { inputBudget } from "@/server/memory-chain";
import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";
import { PROVIDER_PRESETS } from "@/server/providers";
import { PERSONA_TEMPLATES } from "@/core/personas";
import { normalizeLocale } from "@/core/i18n";
import { ensureSecretsLoaded, vaultAvailable } from "@/server/secrets";

export const dynamic = "force-dynamic";

function draft() {
  try {
    return JSON.parse(repo.getSetting("onboardingDraft") ?? "null");
  } catch {
    return null;
  }
}

export const GET = handle(async () => {
  await ensureSecretsLoaded();
  return ok({
    inputBudget: inputBudget(),
    locale: normalizeLocale(repo.getSetting("locale")),
    onboarded: repo.getSetting("onboarded") === "1",
    onboardingDraft: draft(),
    workspaceId: repo.defaultWorkspaceId(),
    providers: repo.listProviders(),
    models: repo.listModels(),
    personas: repo.listPersonas(),
    personaTemplates: PERSONA_TEMPLATES,
    agents: repo.listAgents(),
    conversations: repo.listConversations(),
    groupTemplates: repo.listGroupTemplates(),
    utilityModelConfigId: repo.getUtilityModelId(),
    toolsSettings: repo.getToolsSettings(),
    mcpServers: repo.listMcpServers(),
    vaultAvailable: vaultAvailable(),
    presets: PROVIDER_PRESETS,
  });
});
