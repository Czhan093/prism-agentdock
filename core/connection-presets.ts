import type { ProviderKind } from './types';

export type ConnectionPresetId = 'manual' | 'anthropic' | 'deepseek' | 'gemini' | 'openai' | 'qwen' | 'ollama';
export type QwenRegion = 'cn' | 'intl' | 'us' | 'hk';
export interface ConnectionDraft {
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  apiKey: string;
  /** UI-only shortcut selection, never persisted as a provider protocol or secret. */
  presetId?: ConnectionPresetId;
  region?: QwenRegion;
}
export interface ConnectionPreset {
  id: ConnectionPresetId;
  label: string;
  kind: Exclude<ProviderKind, 'mock'>;
  baseUrl: string;
  needsKey: boolean;
  docs?: string;
}
// Convenience templates, not a ranking or a claim that every model feature is supported.
export const CONNECTION_PRESETS: ConnectionPreset[] = [
  { id: 'manual', label: '手动填写', kind: 'openai-compatible', baseUrl: '', needsKey: false },
  { id: 'anthropic', label: 'Claude / Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', needsKey: true },
  { id: 'deepseek', label: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com', needsKey: true, docs: 'https://api-docs.deepseek.com/quick_start/agent_integrations/' },
  { id: 'gemini', label: 'Gemini / Google', kind: 'openai-compatible', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', needsKey: true, docs: 'https://ai.google.dev/gemini-api/docs/openai' },
  { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', needsKey: true },
  { id: 'qwen', label: 'Qwen / 阿里云百炼', kind: 'openai-compatible', baseUrl: '', needsKey: true, docs: 'https://help.aliyun.com/en/model-studio/base-url' },
  { id: 'ollama', label: 'Ollama（本地）', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', needsKey: false, docs: 'https://docs.ollama.com/api/openai-compatibility' },
];
export const QWEN_REGIONS: { id: QwenRegion; label: string; baseUrl: string }[] = [
  { id: 'cn', label: '中国内地（北京）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { id: 'intl', label: '国际（新加坡）', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
  { id: 'us', label: '美国（弗吉尼亚）', baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1' },
  { id: 'hk', label: '中国香港', baseUrl: 'https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1' },
];
const normalize = (url: string) => url.trim().replace(/\/+$/, '');
export function inferConnectionPreset(baseUrl: string): { presetId: ConnectionPresetId; region?: QwenRegion } {
  const url = normalize(baseUrl);
  const region = QWEN_REGIONS.find((r) => normalize(r.baseUrl) === url);
  if (region) return { presetId: 'qwen', region: region.id };
  const preset = CONNECTION_PRESETS.find((p) => p.baseUrl && normalize(p.baseUrl) === url);
  return { presetId: preset?.id ?? 'manual' };
}
export function chooseConnectionPreset(draft: ConnectionDraft, id: ConnectionPresetId): ConnectionDraft {
  const preset = CONNECTION_PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error('配置预设不存在');
  const previous = CONNECTION_PRESETS.find((p) => p.id === (draft.presetId ?? inferConnectionPreset(draft.baseUrl).presetId));
  const autoName = !draft.name.trim() || draft.name === previous?.label || ['演示模式', '自定义模型服务'].includes(draft.name);
  return {
    kind: preset.kind,
    name: autoName ? (id === 'manual' ? '' : preset.label) : draft.name,
    baseUrl: preset.baseUrl,
    apiKey: '',
    presetId: id,
  };
}
export function chooseQwenRegion(draft: ConnectionDraft, id: QwenRegion | ''): ConnectionDraft {
  const region = QWEN_REGIONS.find((r) => r.id === id);
  return { ...draft, region: region?.id, baseUrl: region?.baseUrl ?? '', apiKey: '' };
}

/** Known cloud templates still need a key after UI-only preset metadata is gone. */
export function requiresKnownApiKey(connection: { kind: ProviderKind; baseUrl: string }): boolean {
  if (connection.kind === "mock") return false;
  if (connection.kind === "openai" || connection.kind === "anthropic") return true;
  const { presetId } = inferConnectionPreset(connection.baseUrl);
  return CONNECTION_PRESETS.find((p) => p.id === presetId)?.needsKey ?? false;
}
