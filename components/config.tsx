"use client";
import { useMemo, useRef, useState } from "react";
import { Eye, EyeOff, RotateCcw, Save } from "lucide-react";
import type { Agent, AgentConfig, ModelConfig, Persona, ProviderConnection, ProviderKind } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { AGENT_COLORS, Button, Field, Input, cx } from "./ui";
import { PERSONA_MAX, personaLengthError, DEFAULT_PERSONA_KEY } from "@/core/personas";
import { CONNECTION_PRESETS, QWEN_REGIONS, chooseConnectionPreset, chooseQwenRegion, inferConnectionPreset, requiresKnownApiKey, type ConnectionDraft, type ConnectionPresetId, type QwenRegion } from "@/core/connection-presets";
import { BUILTIN_TOOLS, allEnabledToolIds } from "@/core/tools";

/** 人格长度提示：显示字数；超过上限时说明不会截断、需要精简后才能保存 */
export function PersonaHint({ text }: { text: string }) {
  const n = [...text].length;
  const over = personaLengthError(text);
  return (
    <div className="mt-2 flex items-start justify-between gap-4 text-xs">
      <p className={over ? "text-red-600" : "text-faint"}>{over ?? "人格只影响说话方式和工作习惯，不会授予插件或工具权限，也不会让模型获得原本没有的能力。"}</p>
      <span className={cx("shrink-0 tabular-nums", over ? "text-red-600" : n > PERSONA_MAX * 0.9 ? "text-amber-600" : "text-faint")}>
        {n.toLocaleString()} / {PERSONA_MAX.toLocaleString()}
      </span>
    </div>
  );
}

/* ---------------- API 连接 ---------------- */

// Keep existing protocol values for stored connections; summaries use neutral wording.
export const KINDS: { value: ProviderKind; label: string }[] = [
  { value: "mock", label: "演示模式" },
  { value: "openai", label: "模型服务" },
  { value: "anthropic", label: "模型服务" },
  { value: "openai-compatible", label: "模型服务" },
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
  if (d.kind !== "mock" && !d.baseUrl.trim()) throw new Error(d.presetId === "qwen" ? "请选择 API Key 所属区域，或填写该区域的服务地址" : "请填写模型服务地址，或选择一个快捷配置");
  const selected = CONNECTION_PRESETS.find((p) => p.id === d.presetId);
  if (d.kind !== "mock" && (selected?.needsKey || requiresKnownApiKey(d)) && !d.apiKey.trim()) throw new Error("请填写这个模型服务提供的 API Key");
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
  const [show, setShow] = useState(false);
  const serviceDraft = useRef<ProviderDraft | null>(null);
  const demo = value.kind === "mock";
  const selectedId = value.presetId ?? inferConnectionPreset(value.baseUrl).presetId;
  const selected = (CONNECTION_PRESETS.find((p) => p.id === selectedId) ?? CONNECTION_PRESETS[0]);
  const needsKey = requiresKnownApiKey(value) || selected.needsKey;
  const up = (p: Partial<ProviderDraft>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-6">
      {(existing || demo) && (
        <Field label="接入方式">
          <div className="py-2 text-[15px]">{demo ? "演示模式" : "连接模型服务"}</div>
        </Field>
      )}
      {!demo && !existing && (
        <>
          <Field label="快捷配置（可选）" hint="可手动填写任意已支持格式的模型服务；预设只帮助填写地址和接口格式。切换预设需重新填写密钥。">
            <select aria-label="快捷配置" value={selectedId} onChange={(e) => onChange(chooseConnectionPreset(value, e.target.value as ConnectionPresetId))} className="w-full cursor-pointer rounded-xl border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-ink">
              {CONNECTION_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Field>
          {selectedId === "qwen" && (
            <Field label="API Key 所属区域" hint="服务地址须与密钥区域一致；也可以手动填写工作空间专属地址。">
              <select aria-label="API Key 所属区域" value={value.region ?? ""} onChange={(e) => onChange(chooseQwenRegion(value, e.target.value as QwenRegion | ""))} className="w-full cursor-pointer rounded-xl border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-ink">
                <option value="">请选择区域…</option>
                {QWEN_REGIONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </Field>
          )}
          {selected.docs && <a href={selected.docs} target="_blank" rel="noreferrer noopener" className="block text-xs text-muted underline underline-offset-4">查看服务商配置说明</a>}
        </>
      )}
      <Field label="名称">
        <Input placeholder={demo ? "演示模式" : "给这个连接起个名字（可选）"} value={value.name} onChange={(e) => up({ name: e.target.value })} />
      </Field>
      {demo ? (
        <p className="text-sm leading-relaxed text-muted">演示模式不调用任何真实 API，也不需要密钥，可离线体验全部流程。</p>
      ) : (
        <>
          <Field label="服务地址（Base URL）" hint="填写服务商提供的地址；远程服务需 HTTPS，本机服务可用 HTTP。">
            <Input placeholder="https://你的模型服务地址" value={value.baseUrl} onChange={(e) => up({ baseUrl: e.target.value })} />
          </Field>
          <Field
            label={needsKey ? "API Key" : "API Key（按服务需要）"}
            hint={
              existing?.remembered
                ? "密钥已通过 Windows 系统加密记住，下次启动自动恢复；留空表示不修改。"
                : existing?.hasSecret
                  ? "密钥已加载到本次运行的内存中；留空表示不修改。"
                  : "默认只保存在本次运行内存中，不写入数据库或备份。"
            }
          >
            <div className="flex items-center gap-2">
              <Input type={show ? "text" : "password"} autoComplete="off" placeholder={existing?.hasSecret ? "••••••（已加载）" : "填写服务商提供的 API Key"} value={value.apiKey} onChange={(e) => up({ apiKey: e.target.value })} />
              <button type="button" aria-label={show ? "隐藏密钥" : "显示密钥"} onClick={() => setShow((v) => !v)} className="press shrink-0 text-faint hover:text-ink cursor-pointer">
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
                <span>加密记住此密钥（Windows DPAPI 系统加密保护，重启软件免重填，不包含在备份文件中）</span>
              </label>
            ) : (
              <p className="mt-2 text-[11px] text-faint">提示：Windows 桌面版支持勾选“系统加密记住密钥”；当前浏览器开发模式仅存内存。</p>
            )}
          </Field>
          <details className="rounded-xl border border-line px-4 py-3 text-sm">
            <summary className="cursor-pointer text-muted">高级连接设置</summary>
            <div className="mt-4">
              <Field label="接口格式" hint={existing ? "创建后格式固定；需要使用其他格式时请新建连接。" : "通常保持默认；使用其他格式时按服务商文档选择。"}>
                <select aria-label="接口格式" disabled={!!existing} value={value.kind === "anthropic" ? "anthropic" : "openai-compatible"} onChange={(e) => up({ kind: e.target.value as ProviderKind, presetId: "manual" })} className="w-full cursor-pointer rounded-xl border border-line bg-white px-3 py-2.5 text-[13px] outline-none disabled:cursor-default disabled:opacity-70">
                  <option value="openai-compatible">Chat Completions（OpenAI 兼容格式）</option>
                  <option value="anthropic">Messages（Anthropic 兼容格式）</option>
                </select>
              </Field>
            </div>
          </details>
          <p className="text-xs text-faint">调用时，助手人格、消息与你选中的资料会发送到：{value.baseUrl.trim() || "尚未填写服务地址"}</p>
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
            {demo ? "返回模型服务配置" : "试用演示模式"}
          </button>
        </div>
      )}
    </div>
  );
}


/* ---------------- 模型选择 ---------------- */

export function ModelSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { models, providers } = useStore();
  const groups = providers
    .map((p) => ({ p, ms: models.filter((m) => m.providerId === p.id && (m.enabled || m.id === value)) }))
    .filter((g) => g.ms.length);
  return (
    <select
      className="w-full cursor-pointer appearance-none border-0 border-b border-line bg-transparent py-2 text-[15px] outline-none focus:border-ink"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">选择模型…</option>
      {groups.map(({ p, ms }) => (
        <optgroup key={p.id} label={p.name}>
          {ms.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
              {m.displayName !== m.modelId ? ` (${m.modelId})` : ""}
              {!m.enabled ? "（已停用）" : ""}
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
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const src = value.source;
  const original = useMemo(() => {
    if (src?.kind === "template") return personaTemplates.find((t) => t.key === src.key)?.text ?? null;
    if (src?.kind === "persona") return personas.find((p) => p.id === src.id)?.text ?? null;
    return null;
  }, [src, personaTemplates, personas]);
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
      showToast(`已保存人格「${p.name}」`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const chip = (active: boolean) =>
    cx("press rounded-full px-3 py-1 text-[13px] cursor-pointer", active ? "bg-ink text-white ring-1 ring-ink" : "bg-white text-ink/80 ring-1 ring-black/10 hover:text-ink hover:ring-black/25");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        {personaTemplates.map((t) => (
          <button key={t.key} type="button" title={t.summary} className={chip(src?.kind === "template" && src.key === t.key)} onClick={() => onChange({ source: { kind: "template", key: t.key }, text: t.text })}>
            {t.name}
          </button>
        ))}
        {personas.length > 0 && <span className="mx-1 h-4 w-px bg-line" />}
        {personas.map((p) => (
          <button key={p.id} type="button" className={chip(src?.kind === "persona" && src.id === p.id)} onClick={() => onChange({ source: { kind: "persona", id: p.id }, text: p.text })}>
            {p.name}
          </button>
        ))}
      </div>
      <textarea
        aria-label="人格设定"
        value={value.text}
        onChange={(e) => onChange({ ...value, text: e.target.value })}
        placeholder="描述这个助手的身份、说话方式和工作习惯…"
        className="mt-4 block min-h-44 w-full resize-y rounded-2xl bg-hover/60 px-4 py-3 text-[14px] leading-relaxed outline-none transition-colors placeholder:text-faint focus:bg-hover"
      />
      <PersonaHint text={value.text} />
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <Button variant="quiet" disabled={!modified} onClick={() => original !== null && onChange({ ...value, text: original })}>
          <RotateCcw size={13} /> 恢复默认
        </Button>
        <Button variant="quiet" disabled={!value.text.trim() || !!personaLengthError(value.text)} onClick={() => setSaving((v) => !v)}>
          <Save size={13} /> 另存为我的人格
        </Button>
        {modified && <span className="text-xs text-amber-600">已修改</span>}
      </div>
      {saving && (
        <div className="mt-2 flex items-center gap-3 animate-fade">
          <Input autoFocus placeholder="人格名称" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && saveAs()} />
          <Button variant="ghost" disabled={!name.trim()} onClick={saveAs}>
            保存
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
    // 不再手动选择颜色：新助手按名字自动分配，仅用于头像和 Tab 圆点区分；已有助手保留原颜色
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
  const model = models.find((m) => m.id === value.modelConfigId);
  const up = (p: Partial<AssistantDraft>) => onChange({ ...value, ...p });
  const enabledToolIds = allEnabledToolIds(toolsSettings, mcpServers);
  const toggleTool = (id: string) => {
    const has = value.allowedToolIds.includes(id);
    up({ allowedToolIds: has ? value.allowedToolIds.filter((x) => x !== id) : [...value.allowedToolIds, id] });
  };
  return (
    <div className="space-y-7">
      <Field label="名字">
        <Input placeholder="例如 Marcus" value={value.name} onChange={(e) => up({ name: e.target.value })} />
      </Field>
      <Field label="模型" hint={models.length === 0 ? "还没有可用模型，请先在“模型与 API”中添加。" : undefined}>
        <ModelSelect value={value.modelConfigId} onChange={(id) => up({ modelConfigId: id })} />
      </Field>
      <div>
        <div className="mb-2 text-[13px] font-medium text-muted">人格</div>
        <PersonaEditor value={value.persona} onChange={(persona) => up({ persona })} />
      </div>
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="text-[13px] font-medium text-muted">长期记忆</div>
          <p className="mt-1 text-xs leading-relaxed text-faint">
            自动把较早的对话整理成摘要，并记住你的偏好等长期事实；每次回答时在本机挑出相关记忆一起参考。
            原始对话始终完整保存。只有长对话才偶尔调用一次模型整理，会产生少量用量。
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={value.memoryAuto}
          aria-label="长期记忆"
          onClick={() => up({ memoryAuto: !value.memoryAuto })}
          className={cx("press relative mt-1 h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", value.memoryAuto ? "bg-ink" : "bg-line")}
        >
          <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", value.memoryAuto ? "left-[18px]" : "left-0.5")} />
        </button>
      </div>

      <div className="rounded-2xl bg-hover/40 p-4">
        <div className="flex items-start justify-between gap-6">
          <div>
            <div className="text-[13px] font-medium text-ink">工具与插件权限（分头干活）</div>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              开启并勾选后，这位助手在单聊或群聊里就能主动查资料、读文件或调用 MCP 插件。新添加的插件默认不授权。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={value.toolsEnabled}
            aria-label="允许此助手使用工具"
            onClick={() => up({ toolsEnabled: !value.toolsEnabled })}
            className={cx("press relative mt-1 h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", value.toolsEnabled ? "bg-ink" : "bg-line")}
          >
            <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", value.toolsEnabled ? "left-[18px]" : "left-0.5")} />
          </button>
        </div>
        {value.toolsEnabled && (
          <div className="mt-4 space-y-3 border-t border-line pt-3 animate-fade">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted">勾选允许使用的工具（仅显示已在“工具”页启用的项）</span>
              <div className="flex items-center gap-1">
                <Button variant="quiet" className="h-7 text-xs" disabled={enabledToolIds.length === 0} onClick={() => up({ allowedToolIds: enabledToolIds })}>
                  一键全选已启用
                </Button>
                {value.allowedToolIds.length > 0 && (
                  <Button variant="quiet" className="h-7 text-xs" onClick={() => up({ allowedToolIds: [] })}>
                    清空
                  </Button>
                )}
              </div>
            </div>
            {enabledToolIds.length === 0 ? (
              <p className="text-xs text-amber-700">
                当前还没有在全局启用任何工具。
                <button type="button" onClick={() => setView("tools")} className="ml-1 underline underline-offset-2 cursor-pointer">
                  去“工具”页开启
                </button>
              </p>
            ) : (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {BUILTIN_TOOLS.filter((t) => toolsSettings.enabledBuiltins.includes(t.id)).map((t) => {
                  const checked = value.allowedToolIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={cx(
                        "flex items-start gap-2.5 rounded-xl bg-white px-3 py-2 text-xs ring-1 cursor-pointer transition-colors",
                        checked ? "ring-ink/30" : "ring-black/6 hover:ring-black/15"
                      )}
                    >
                      <input type="checkbox" checked={checked} onChange={() => toggleTool(t.id)} className="mt-0.5 size-3.5 accent-ink cursor-pointer" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-ink">{t.label}</span>
                        <span className="block text-[11px] text-faint">{t.shortLabel}{t.needsDirs ? ` · ${toolsSettings.allowedDirs.length} 个目录` : ""}</span>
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
                          <span className="block text-[11px] text-faint">MCP 插件 · {s.tools.length} 个工具</span>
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
          label={model.params.temperature === "supported" ? `温度 ${value.temperature === null ? "（模型默认）" : value.temperature.toFixed(1)}` : "温度"}
          hint={
            model.params.temperature === "supported"
              ? undefined
              : model.params.temperature === "unsupported"
                ? "这个模型不支持自定义温度。"
                : "尚未确认这个模型是否支持温度，不会发送该参数；可在“模型与 API”中修改。"
          }
        >
          {model.params.temperature === "supported" && (
            <div className="flex items-center gap-4">
              <input type="range" min={0} max={2} step={0.1} value={value.temperature ?? 1} onChange={(e) => up({ temperature: Number(e.target.value) })} className="flex-1 accent-ink" />
              {value.temperature !== null && (
                <Button variant="quiet" onClick={() => up({ temperature: null })}>
                  使用默认
                </Button>
              )}
            </div>
          )}
        </Field>
      )}
    </div>
  );
}
