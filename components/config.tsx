"use client";
import { useMemo, useRef, useState } from "react";
import { Eye, EyeOff, RotateCcw, Save } from "lucide-react";
import type { Agent, AgentConfig, ModelConfig, Persona, ProviderConnection, ProviderKind } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { t as translate } from "@/core/i18n";
import { AGENT_COLORS, Button, Field, Input, cx } from "./ui";
import { PERSONA_MAX, personaLengthError, DEFAULT_PERSONA_KEY } from "@/core/personas";
import { CONNECTION_PRESETS, QWEN_REGIONS, chooseConnectionPreset, chooseQwenRegion, inferConnectionPreset, requiresKnownApiKey, type ConnectionDraft, type ConnectionPresetId, type QwenRegion } from "@/core/connection-presets";
import { BUILTIN_TOOLS, allEnabledToolIds } from "@/core/tools";

/** 人格长度提示：显示字数；超过上限时说明不会截断、需要精简后才能保存 */
export function PersonaHint({ text }: { text: string }) {
  const { t } = useI18n();
  const n = [...text].length;
  const over = !!personaLengthError(text);
  return (
    <div className="mt-2 flex items-start justify-between gap-4 text-xs">
      <p className={over ? "text-red-600" : "text-faint"}>
        {over ? t("config.personaTooLong", { count: n, max: PERSONA_MAX }) : t("config.personaHintDefault")}
      </p>
      <span className={cx("shrink-0 tabular-nums", over ? "text-red-600" : n > PERSONA_MAX * 0.9 ? "text-amber-600" : "text-faint")}>
        {n.toLocaleString()} / {PERSONA_MAX.toLocaleString()}
      </span>
    </div>
  );
}

/* ---------------- API 连接 ---------------- */

// Keep existing protocol values for stored connections; summaries use neutral wording.
export const KINDS: { value: ProviderKind; label: string }[] = [
  { value: "mock", label: "Demo mode" },
  { value: "openai", label: "Model service" },
  { value: "anthropic", label: "Model service" },
  { value: "openai-compatible", label: "Model service" },
];
export type ProviderDraft = ConnectionDraft & { remember?: boolean };
export const emptyProviderDraft = (): ProviderDraft => ({ kind: "openai-compatible", name: "", baseUrl: "", apiKey: "", presetId: "manual", remember: false });
export const providerDraftOf = (p: ProviderConnection): ProviderDraft => ({
  kind: p.kind,
  name: p.name,
  baseUrl: p.kind === "mock" ? "" : p.baseUrl,
  apiKey: "",
  remember: !!p.remembered,
  ...inferConnectionPreset(p.baseUrl),
});

/** Shortcuts fill UI fields only. Provider storage and protocol identifiers remain unchanged. */
export async function saveProvider(d: ProviderDraft, existing: ProviderConnection | null): Promise<ProviderConnection> {
  const locale = useStore.getState().locale;
  if (existing) {
    return api<ProviderConnection>(`/api/providers/${existing.id}`, {
      method: "PATCH",
      body: {
        name: d.name || existing.name,
        ...(existing.kind !== "mock" ? { baseUrl: d.baseUrl || existing.baseUrl } : {}),
        ...(d.apiKey ? { apiKey: d.apiKey } : {}),
        ...(existing.kind !== "mock" && d.remember !== undefined ? { remember: d.remember } : {}),
      },
    });
  }
  if (d.kind !== "mock" && !d.baseUrl.trim()) {
    throw new Error(d.presetId === "qwen" ? translate(locale, "config.errNeedQwenRegion") : translate(locale, "config.errNeedBaseUrl"));
  }
  const selected = CONNECTION_PRESETS.find((p) => p.id === d.presetId);
  if (d.kind !== "mock" && (selected?.needsKey || requiresKnownApiKey(d)) && !d.apiKey.trim()) {
    throw new Error(translate(locale, "config.errNeedApiKey"));
  }
  return api<ProviderConnection>("/api/providers", {
    body: {
      kind: d.kind,
      name: d.name || undefined,
      baseUrl: d.baseUrl || undefined,
      apiKey: d.apiKey,
      ...(d.kind !== "mock" && d.remember ? { remember: true } : {}),
    },
  });
}

export function ProviderFields({ value, onChange, existing }: { value: ProviderDraft; onChange: (d: ProviderDraft) => void; existing: ProviderConnection | null }) {
  const vaultAvailable = useStore((s) => s.vaultAvailable);
  const { t, presetLabel, qwenRegionLabel } = useI18n();
  const [show, setShow] = useState(false);
  const serviceDraft = useRef<ProviderDraft | null>(null);
  const demo = value.kind === "mock";
  const selectedId = value.presetId ?? inferConnectionPreset(value.baseUrl).presetId;
  const selected = CONNECTION_PRESETS.find((p) => p.id === selectedId) ?? CONNECTION_PRESETS[0];
  const needsKey = requiresKnownApiKey(value) || selected.needsKey;
  const up = (p: Partial<ProviderDraft>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-6">
      {(existing || demo) && (
        <Field label={t("config.connectionType")}>
          <div className="py-2 text-[15px]">{demo ? t("kind.mock") : t("config.connectModelService")}</div>
        </Field>
      )}
      {!demo && !existing && (
        <>
          <Field label={t("config.quickPreset")} hint={t("config.quickPresetHint")}>
            <select aria-label={t("config.quickPreset")} value={selectedId} onChange={(e) => onChange(chooseConnectionPreset(value, e.target.value as ConnectionPresetId))} className="w-full cursor-pointer rounded-xl border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-ink">
              {CONNECTION_PRESETS.map((p) => <option key={p.id} value={p.id}>{presetLabel(p.id)}</option>)}
            </select>
          </Field>
          {selectedId === "qwen" && (
            <Field label={t("config.qwenRegion")} hint={t("config.qwenRegionHint")}>
              <select aria-label={t("config.qwenRegion")} value={value.region ?? ""} onChange={(e) => onChange(chooseQwenRegion(value, e.target.value as QwenRegion | ""))} className="w-full cursor-pointer rounded-xl border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-ink">
                <option value="">{t("config.chooseRegion")}</option>
                {QWEN_REGIONS.map((r) => <option key={r.id} value={r.id}>{qwenRegionLabel(r.id)}</option>)}
              </select>
            </Field>
          )}
          {selected.docs && <a href={selected.docs} target="_blank" rel="noreferrer noopener" className="block text-xs text-muted underline underline-offset-4">{t("config.viewProviderDocs")}</a>}
        </>
      )}
      <Field label={t("config.name")}>
        <Input placeholder={demo ? t("kind.mock") : t("config.connectionNamePlaceholder")} value={value.name} onChange={(e) => up({ name: e.target.value })} />
      </Field>
      {demo ? (
        <p className="text-sm leading-relaxed text-muted">{t("config.demoExplain")}</p>
      ) : (
        <>
          <Field label={t("config.baseUrl")} hint={t("config.baseUrlHint")}>
            <Input placeholder={t("config.baseUrlPlaceholder")} value={value.baseUrl} onChange={(e) => up({ baseUrl: e.target.value })} />
          </Field>
          <Field
            label={needsKey ? t("config.apiKey") : t("config.apiKeyOptional")}
            hint={
              existing?.remembered
                ? t("config.keyHintRemembered")
                : existing?.hasSecret
                  ? t("config.keyHintMemory")
                  : t("config.keyHintDefault")
            }
          >
            <div className="flex items-center gap-2">
              <Input type={show ? "text" : "password"} autoComplete="off" placeholder={existing?.hasSecret ? t("config.keyPlaceholderLoaded") : t("config.keyPlaceholder")} value={value.apiKey} onChange={(e) => up({ apiKey: e.target.value })} />
              <button type="button" aria-label={show ? t("config.hideKey") : t("config.showKey")} onClick={() => setShow((v) => !v)} className="press shrink-0 text-faint hover:text-ink cursor-pointer">
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {vaultAvailable ? (
              <label className="mt-2.5 flex items-center gap-2 text-xs text-muted cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!!value.remember}
                  onChange={(e) => up({ remember: e.target.checked })}
                  className="size-3.5 accent-ink cursor-pointer"
                />
                <span>{t("config.rememberKeyLabel")}</span>
              </label>
            ) : (
              <p className="mt-2 text-[11px] text-faint">{t("config.rememberKeyBrowserHint")}</p>
            )}
          </Field>
          <details className="rounded-xl border border-line px-4 py-3 text-sm">
            <summary className="cursor-pointer text-muted">{t("config.advancedConnection")}</summary>
            <div className="mt-4">
              <Field label={t("config.protocolFormat")} hint={existing ? t("config.protocolFixedHint") : t("config.protocolDefaultHint")}>
                <select aria-label={t("config.protocolFormat")} disabled={!!existing} value={value.kind === "anthropic" ? "anthropic" : "openai-compatible"} onChange={(e) => up({ kind: e.target.value as ProviderKind, presetId: "manual" })} className="w-full cursor-pointer rounded-xl border border-line bg-white px-3 py-2.5 text-[13px] outline-none disabled:cursor-default disabled:opacity-70">
                  <option value="openai-compatible">{t("config.protocolOpenAI")}</option>
                  <option value="anthropic">{t("config.protocolAnthropic")}</option>
                </select>
              </Field>
            </div>
          </details>
          <p className="text-xs text-faint">{t("config.dataDestination", { url: value.baseUrl.trim() || t("config.baseUrlNotSet") })}</p>
        </>
      )}
      {!existing && (
        <div className="border-t border-line pt-3 text-xs text-muted">
          <button type="button" className="cursor-pointer underline underline-offset-4 hover:text-ink" onClick={() => {
            setShow(false);
            if (demo) onChange(serviceDraft.current ?? emptyProviderDraft());
            else {
              serviceDraft.current = value;
              onChange({ ...emptyProviderDraft(), kind: "mock" });
            }
          }}>
            {demo ? t("config.backToService") : t("config.tryDemoMode")}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------------- 模型选择 ---------------- */

export function ModelSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { models, providers } = useStore();
  const { t } = useI18n();
  const groups = providers
    .map((p) => ({ p, ms: models.filter((m) => m.providerId === p.id && (m.enabled || m.id === value)) }))
    .filter((g) => g.ms.length);
  return (
    <select
      className="w-full cursor-pointer appearance-none border-0 border-b border-line bg-transparent py-2 text-[15px] outline-none focus:border-ink"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{t("config.selectModel")}</option>
      {groups.map(({ p, ms }) => (
        <optgroup key={p.id} label={p.name}>
          {ms.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
              {m.displayName !== m.modelId ? ` (${m.modelId})` : ""}
              {!m.enabled ? t("config.modelDisabledTag") : ""}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/* ---------------- 人格编辑 ---------------- */

export type PersonaSource = { kind: "template"; key: string } | { kind: "persona"; id: string } | null;
export interface PersonaDraft {
  source: PersonaSource;
  text: string;
}

export function PersonaEditor({ value, onChange }: { value: PersonaDraft; onChange: (d: PersonaDraft) => void }) {
  const { personaTemplates, personas, refresh, showToast } = useStore();
  const { t, defaultPersona } = useI18n();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const src = value.source;
  const original = useMemo(() => {
    if (src?.kind === "template") {
      if (src.key === DEFAULT_PERSONA_KEY) return defaultPersona.text;
      return personaTemplates.find((tpl) => tpl.key === src.key)?.text ?? null;
    }
    if (src?.kind === "persona") return personas.find((p) => p.id === src.id)?.text ?? null;
    return null;
  }, [src, personaTemplates, personas, defaultPersona.text]);
  const modified = original !== null && original !== value.text;

  async function saveAs() {
    setErr("");
    try {
      const templateKey = src?.kind === "template" ? src.key : src?.kind === "persona" ? (personas.find((p) => p.id === src.id)?.templateKey ?? null) : null;
      const p = await api<Persona>("/api/personas", { body: { name, text: value.text, templateKey } });
      await refresh();
      onChange({ source: { kind: "persona", id: p.id }, text: p.text });
      setSaving(false);
      setName("");
      showToast(t("config.personaSaved", { name: p.name }));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const chip = (active: boolean) =>
    cx("press rounded-full px-3 py-1 text-[13px] cursor-pointer", active ? "bg-ink text-white ring-1 ring-ink" : "bg-white text-ink/80 ring-1 ring-black/10 hover:text-ink hover:ring-black/25");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        {personaTemplates.map((tpl) => {
          const isDef = tpl.key === DEFAULT_PERSONA_KEY;
          const label = isDef ? defaultPersona.name : tpl.name;
          const summary = isDef ? defaultPersona.summary : tpl.summary;
          const text = isDef ? defaultPersona.text : tpl.text;
          return (
            <button key={tpl.key} type="button" title={summary} className={chip(src?.kind === "template" && src.key === tpl.key)} onClick={() => onChange({ source: { kind: "template", key: tpl.key }, text })}>
              {label}
            </button>
          );
        })}
        {personas.length > 0 && <span className="mx-1 h-4 w-px bg-line" />}
        {personas.map((p) => (
          <button key={p.id} type="button" className={chip(src?.kind === "persona" && src.id === p.id)} onClick={() => onChange({ source: { kind: "persona", id: p.id }, text: p.text })}>
            {p.name}
          </button>
        ))}
      </div>
      <textarea
        aria-label={t("config.personaTextareaLabel")}
        value={value.text}
        onChange={(e) => onChange({ ...value, text: e.target.value })}
        placeholder={t("config.personaTextareaPlaceholder")}
        className="mt-4 block min-h-44 w-full resize-y rounded-2xl bg-hover/60 px-4 py-3 text-[14px] leading-relaxed outline-none transition-colors placeholder:text-faint focus:bg-hover"
      />
      <PersonaHint text={value.text} />
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <Button variant="quiet" disabled={!modified} onClick={() => original !== null && onChange({ ...value, text: original })}>
          <RotateCcw size={13} /> {t("common.restoreDefault")}
        </Button>
        <Button variant="quiet" disabled={!value.text.trim() || !!personaLengthError(value.text)} onClick={() => setSaving((v) => !v)}>
          <Save size={13} /> {t("config.saveAsMyPersona")}
        </Button>
        {modified && <span className="text-xs text-amber-600">{t("config.modified")}</span>}
      </div>
      {saving && (
        <div className="mt-2 flex items-center gap-3 animate-fade">
          <Input autoFocus placeholder={t("config.personaNamePlaceholder")} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && saveAs()} />
          <Button variant="ghost" disabled={!name.trim()} onClick={saveAs}>
            {t("common.save")}
          </Button>
        </div>
      )}
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
    </div>
  );
}

/* ---------------- 助手 ---------------- */

export interface AssistantDraft {
  name: string;
  color: string;
  modelConfigId: string;
  persona: PersonaDraft;
  temperature: number | null;
  /** 长期记忆（记忆链），默认开启 */
  memoryAuto: boolean;
  /** 工具权限：默认关闭，默认不授权任何工具或插件 */
  toolsEnabled: boolean;
  allowedToolIds: string[];
}

export function assistantDraftOf(a: Agent | null, models: ModelConfig[], defaultPersonaText = ""): AssistantDraft {
  if (!a) {
    const firstModel = models.find((m) => m.enabled);
    return {
      name: "",
      color: "",
      modelConfigId: firstModel?.id ?? "",
      persona: { source: { kind: "template", key: DEFAULT_PERSONA_KEY }, text: defaultPersonaText },
      temperature: null,
      memoryAuto: true,
      toolsEnabled: false,
      allowedToolIds: [],
    };
  }
  return {
    name: a.name,
    color: a.color,
    modelConfigId: a.modelConfigId ?? "",
    persona: { source: a.personaId ? { kind: "persona", id: a.personaId } : null, text: a.persona ?? "" },
    temperature: a.temperature,
    memoryAuto: a.memory?.auto !== false,
    toolsEnabled: !!a.tools?.enabled,
    allowedToolIds: [...(a.tools?.allowedIds ?? [])],
  };
}

/** 按名字稳定地分配一个头像颜色 */
export function autoColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return AGENT_COLORS[h % AGENT_COLORS.length];
}

export function assistantPayload(d: AssistantDraft): Partial<AgentConfig> {
  return {
    name: d.name,
    color: d.color || autoColor(d.name),
    modelConfigId: d.modelConfigId,
    persona: d.persona.text,
    personaId: d.persona.source?.kind === "persona" ? d.persona.source.id : null,
    temperature: d.temperature,
    memory: { auto: d.memoryAuto },
    tools: { enabled: d.toolsEnabled, allowedIds: d.allowedToolIds },
  };
}

/** 新建或更新助手（已有 id 时保存为新版本，不重复创建） */
export function saveAssistant(d: AssistantDraft, existingId: string | null): Promise<Agent> {
  return api<Agent>(existingId ? `/api/agents/${existingId}` : "/api/agents", { method: existingId ? "PUT" : "POST", body: assistantPayload(d) });
}

export function AssistantFields({ value, onChange }: { value: AssistantDraft; onChange: (d: AssistantDraft) => void }) {
  const { models, toolsSettings, mcpServers, setView } = useStore();
  const { t, builtinTool } = useI18n();
  const model = models.find((m) => m.id === value.modelConfigId);
  const up = (p: Partial<AssistantDraft>) => onChange({ ...value, ...p });
  const enabledToolIds = allEnabledToolIds(toolsSettings, mcpServers);
  const toggleTool = (id: string) => {
    const has = value.allowedToolIds.includes(id);
    up({ allowedToolIds: has ? value.allowedToolIds.filter((x) => x !== id) : [...value.allowedToolIds, id] });
  };
  return (
    <div className="space-y-7">
      <Field label={t("config.assistantName")}>
        <Input placeholder={t("config.assistantNamePlaceholder")} value={value.name} onChange={(e) => up({ name: e.target.value })} />
      </Field>
      <Field label={t("config.model")} hint={models.length === 0 ? t("config.noModelHint") : undefined}>
        <ModelSelect value={value.modelConfigId} onChange={(id) => up({ modelConfigId: id })} />
      </Field>
      <div>
        <div className="mb-2 text-[13px] font-medium text-muted">{t("config.persona")}</div>
        <PersonaEditor value={value.persona} onChange={(persona) => up({ persona })} />
      </div>
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="text-[13px] font-medium text-muted">{t("config.longTermMemory")}</div>
          <p className="mt-1 text-xs leading-relaxed text-faint">{t("config.longTermMemoryDesc")}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={value.memoryAuto}
          aria-label={t("config.longTermMemory")}
          onClick={() => up({ memoryAuto: !value.memoryAuto })}
          className={cx("press relative mt-1 h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", value.memoryAuto ? "bg-ink" : "bg-line")}
        >
          <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", value.memoryAuto ? "left-[18px]" : "left-0.5")} />
        </button>
      </div>

      <div className="rounded-2xl bg-hover/40 p-4">
        <div className="flex items-start justify-between gap-6">
          <div>
            <div className="text-[13px] font-medium text-ink">{t("config.toolsPermissionTitle")}</div>
            <p className="mt-1 text-xs leading-relaxed text-muted">{t("config.toolsPermissionDesc")}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={value.toolsEnabled}
            aria-label={t("config.allowToolsAria")}
            onClick={() => up({ toolsEnabled: !value.toolsEnabled })}
            className={cx("press relative mt-1 h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", value.toolsEnabled ? "bg-ink" : "bg-line")}
          >
            <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", value.toolsEnabled ? "left-[18px]" : "left-0.5")} />
          </button>
        </div>
        {value.toolsEnabled && (
          <div className="mt-4 space-y-3 border-t border-line pt-3 animate-fade">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted">{t("config.selectToolsHint")}</span>
              <div className="flex items-center gap-1">
                <Button variant="quiet" className="h-7 text-xs" disabled={enabledToolIds.length === 0} onClick={() => up({ allowedToolIds: enabledToolIds })}>
                  {t("config.selectAllEnabled")}
                </Button>
                {value.allowedToolIds.length > 0 && (
                  <Button variant="quiet" className="h-7 text-xs" onClick={() => up({ allowedToolIds: [] })}>
                    {t("common.clear")}
                  </Button>
                )}
              </div>
            </div>
            {enabledToolIds.length === 0 ? (
              <p className="text-xs text-amber-700">
                {t("config.noToolsEnabled")}{" "}
                <button type="button" onClick={() => setView("tools")} className="underline underline-offset-2 cursor-pointer">
                  {t("config.goEnableTools")}
                </button>
              </p>
            ) : (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {BUILTIN_TOOLS.filter((tool) => toolsSettings.enabledBuiltins.includes(tool.id)).map((tool) => {
                  const checked = value.allowedToolIds.includes(tool.id);
                  const loc = builtinTool(tool.id);
                  return (
                    <label
                      key={tool.id}
                      className={cx(
                        "flex items-start gap-2.5 rounded-xl bg-white px-3 py-2 text-xs ring-1 cursor-pointer transition-colors",
                        checked ? "ring-ink/30" : "ring-black/6 hover:ring-black/15"
                      )}
                    >
                      <input type="checkbox" checked={checked} onChange={() => toggleTool(tool.id)} className="mt-0.5 size-3.5 accent-ink cursor-pointer" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-ink">{loc?.label ?? tool.label}</span>
                        <span className="block text-[11px] text-faint">
                          {loc?.short ?? tool.shortLabel}
                          {tool.needsDirs ? ` · ${t("config.dirsCount", { count: toolsSettings.allowedDirs.length })}` : ""}
                        </span>
                      </span>
                    </label>
                  );
                })}
                {mcpServers
                  .filter((s) => s.enabled)
                  .map((s) => {
                    const id = `mcp:${s.id}`;
                    const checked = value.allowedToolIds.includes(id);
                    return (
                      <label
                        key={id}
                        className={cx(
                          "flex items-start gap-2.5 rounded-xl bg-white px-3 py-2 text-xs ring-1 cursor-pointer transition-colors",
                          checked ? "ring-ink/30" : "ring-black/6 hover:ring-black/15"
                        )}
                      >
                        <input type="checkbox" checked={checked} onChange={() => toggleTool(id)} className="mt-0.5 size-3.5 accent-ink cursor-pointer" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-ink">{s.name}</span>
                          <span className="block text-[11px] text-faint">{t("config.mcpPluginTools", { count: s.tools.length })}</span>
                        </span>
                      </label>
                    );
                  })}
              </div>
            )}
          </div>
        )}
      </div>
      {model && (
        <Field
          label={
            model.params.temperature === "supported"
              ? t("config.tempWithVal", { val: value.temperature === null ? t("config.tempModelDefault") : value.temperature.toFixed(1) })
              : t("config.tempLabel")
          }
          hint={
            model.params.temperature === "supported"
              ? undefined
              : model.params.temperature === "unsupported"
                ? t("config.tempUnsupportedHint")
                : t("config.tempUnknownHint")
          }
        >
          {model.params.temperature === "supported" && (
            <div className="flex items-center gap-4">
              <input type="range" min={0} max={2} step={0.1} value={value.temperature ?? 1} onChange={(e) => up({ temperature: Number(e.target.value) })} className="flex-1 accent-ink" />
              {value.temperature !== null && (
                <Button variant="quiet" onClick={() => up({ temperature: null })}>
                  {t("config.useDefault")}
                </Button>
              )}
            </div>
          )}
        </Field>
      )}
    </div>
  );
}
