"use client";
import type { Agent, ModelConfig, ParamSupport, ProviderConnection } from "@/core/types";
import { api } from "./api";
import { useStore, type OnboardingDraft } from "./store";
import { t } from "@/core/i18n";
import { saveAssistant, saveProvider, type AssistantDraft, type ProviderDraft } from "@/components/config";

export interface ModelDraft {
  modelId: string;
  displayName: string;
  temperature: ParamSupport;
}

export interface RemoteModel {
  id: string;
  name: string;
}

/**
 * 读取提供商的模型列表（只读取列表，不产生生成费用）。
 * 传入 currentInput 表示允许自动填入：只返回一个模型且输入为空时，autoPick 给出这个模型。
 * 输入状态在响应到达之后才读取——等待期间用户手动填写了，或之前已有选择，都保留原值。
 */
export async function loadRemoteModels(providerId: string, currentInput?: () => string): Promise<{ models: RemoteModel[]; autoPick: RemoteModel | null }> {
  const r = await api<{ models: RemoteModel[] }>(`/api/providers/${providerId}/remote-models`);
  const autoPick = currentInput && r.models.length === 1 && !currentInput().trim() ? r.models[0] : null;
  return { models: r.models, autoPick };
}

/**
 * 引导各步骤的保存逻辑：已有实体时更新，没有时才创建。返回下一步的实体 ID。
 * 只把实体 ID 与步骤号写入服务端草稿，不保存密钥或表单文本。
 */
export async function persistDraft(ids: OnboardingDraft, step: number) {
  await api("/api/settings", { body: { onboardingDraft: { ...ids, step } } });
}

export async function providerStep(ids: OnboardingDraft, draft: ProviderDraft, existing: ProviderConnection | null): Promise<OnboardingDraft> {
  const p = await saveProvider(draft, existing);
  return { ...ids, providerId: p.id };
}

/** 返回 { ids, model, modelChanged }：modelChanged 表示已有助手需要重新保存 */
export async function modelStep(ids: OnboardingDraft, draft: ModelDraft, providerId: string, existing: ModelConfig | null) {
  const modelId = draft.modelId.trim();
  if (!modelId) throw new Error(t(useStore.getState().locale, "store.modelIdRequired"));
  let model: ModelConfig;
  let modelChanged = false;
  if (existing && existing.providerId === providerId) {
    modelChanged = existing.modelId !== modelId;
    model = await api<ModelConfig>(`/api/models/${existing.id}`, {
      method: "PATCH",
      body: { modelId, displayName: draft.displayName || modelId, temperature: draft.temperature },
    });
  } else {
    const r = await api<{ model: ModelConfig }>("/api/models", { body: { providerId, modelId, displayName: draft.displayName || undefined, temperature: draft.temperature } });
    model = r.model;
  }
  return { ids: { ...ids, modelConfigId: model.id }, model, modelChanged };
}

export async function assistantStep(ids: OnboardingDraft, draft: AssistantDraft, existing: Agent | null): Promise<{ ids: OnboardingDraft; assistant: Agent }> {
  const a = await saveAssistant(draft, existing?.id ?? null);
  return { ids: { ...ids, assistantId: a.id }, assistant: a };
}
