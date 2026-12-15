"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CloudDownload, Loader2, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { ModelConfig, ParamSupport, ProviderConnection } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { requiresKnownApiKey } from "@/core/connection-presets";
import { useEditDraft } from "@/lib/useEditDraft";
import { loadRemoteModels } from "@/lib/onboarding";
import { KINDS, ProviderFields, emptyProviderDraft, providerDraftOf, saveProvider, type ProviderDraft } from "./config";
import { TemperatureSupport } from "./Onboarding";
import { Button, Dot, Field, IconButton, Input, cx } from "./ui";

/** 按提供商能力获取模型列表；失败与“成功但为空”分别提示 */
export function RemoteModelList({ provider, onPick, selected, existing, autoLoad }: { provider: ProviderConnection; onPick: (id: string, name: string) => void; selected?: string; existing?: Set<string>; autoLoad?: boolean }) {
  const { t } = useI18n();
  const [state, setState] = useState<{ status: "idle" | "loading" | "ok" | "error"; models: { id: string; name: string }[]; error?: string }>({ status: "idle", models: [] });
  const [q, setQ] = useState("");
  const latestSelected = useRef(selected);
  useEffect(() => {
    latestSelected.current = selected;
  }, [selected]);
  const requestSeq = useRef(0);
  useEffect(() => {
    setState({ status: "idle", models: [] });
    if (autoLoad) void load(true);
    return () => {
      requestSeq.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.id, autoLoad]);

  async function load(auto = false) {
    const seq = ++requestSeq.current;
    setState({ status: "loading", models: [] });
    try {
      const r = await loadRemoteModels(provider.id, auto ? () => latestSelected.current ?? "" : undefined);
      if (seq !== requestSeq.current) return;
      setState({ status: "ok", models: r.models });
      if (r.autoPick) onPick(r.autoPick.id, r.autoPick.name);
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setState({ status: "error", models: [], error: (e as Error).message });
    }
  }
  const shown = state.models.filter((m) => !q || m.id.toLowerCase().includes(q.toLowerCase()) || m.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div>
      <div className="flex items-center gap-3">
        <Button variant="ghost" onClick={() => void load()} disabled={state.status === "loading"} className="-ml-3.5">
          {state.status === "loading" ? <Loader2 size={14} className="animate-spin" /> : <CloudDownload size={14} />}
          {t("models.fetchList")}
        </Button>
        {state.status === "ok" && state.models.length > 0 && (
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("models.filterPlaceholder")} className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint" />
        )}
      </div>
      {state.status === "error" && (
        <p role="alert" className="mt-2 text-sm text-red-600 animate-fade">
          {t("models.fetchFailed", { err: state.error ?? "" })}
        </p>
      )}
      {state.status === "ok" && state.models.length === 0 && (
        <p className="mt-2 text-sm text-amber-600 animate-fade">{t("models.emptyRemote")}</p>
      )}
      {state.status === "ok" && state.models.length > 0 && (
        <div className="-mx-2 mt-2 max-h-52 overflow-y-auto animate-fade">
          {shown.map((m) => {
            const added = existing?.has(m.id);
            return (
              <button
                key={m.id}
                type="button"
                disabled={added}
                onClick={() => onPick(m.id, m.name)}
                className={cx("press flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left text-[13px] cursor-pointer disabled:cursor-default", selected === m.id ? "bg-hover" : "hover:bg-hover/60")}
              >
                <span className="min-w-0 flex-1 truncate font-mono">{m.id}</span>
                {m.name !== m.id && <span className="truncate text-xs text-muted">{m.name}</span>}
                {added ? <span className="text-xs text-faint">{t("models.addedTag")}</span> : selected === m.id ? <Check size={13} /> : null}
              </button>
            );
          })}
          {shown.length === 0 && <p className="px-2 py-2 text-xs text-faint">{t("models.noMatchingModels")}</p>}
        </div>
      )}
    </div>
  );
}

export function ModelsPage() {
  const { providers, refresh } = useStore();
  const { t } = useI18n();
  const connections = providers.filter((p) => p.kind !== "mock");
  const demos = providers.filter((p) => p.kind === "mock");
  const defaultSelection = connections[0]?.id ?? "new";
  const [selected, setSelected] = useState<string | null>(defaultSelection);
  useEffect(() => {
    if (selected !== "new" && !providers.some((p) => p.id === selected)) setSelected(defaultSelection);
  }, [defaultSelection, providers, selected]);
  const provider = providers.find((p) => p.id === selected) ?? null;

  return (
    <div className="flex h-full">
      <aside className="flex w-72 shrink-0 flex-col px-3 pt-6">
        <div className="mb-3 flex items-center justify-between px-2">
          <h2 className="text-[15px] font-semibold tracking-tight">{t("models.apiConnections")}</h2>
          <Button variant="quiet" onClick={() => setSelected("new")}>
            <Plus size={14} /> {t("models.addBtn")}
          </Button>
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto pb-4">
          {connections.map((p) => (
            <button
              key={p.id}
              onClick={() => setSelected(p.id)}
              className={cx("press flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left cursor-pointer", selected === p.id ? "bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "hover:bg-hover/70")}
            >
              <Dot color={!requiresKnownApiKey(p) || p.hasSecret ? "#10b981" : "#f59e0b"} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.name}</span>
                <span className="block truncate text-xs text-muted">{p.baseUrl}</span>
              </span>
            </button>
          ))}
          {selected === "new" && (
            <div className="flex items-center gap-3 rounded-2xl bg-white px-3 py-2.5 text-sm font-medium shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
              <Plus size={14} className="text-muted" /> {t("models.newConnectionItem")}
            </div>
          )}
          {demos.length > 0 && (
            <div className="mt-4 space-y-0.5 border-t border-line pt-3">
              <p className="px-3 pb-1 text-xs text-muted">{t("models.offlineDemoSection")}</p>
              {demos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={selected === p.id}
                  onClick={() => setSelected(p.id)}
                  className={cx(
                    "press flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs",
                    selected === p.id ? "bg-hover/70 text-ink" : "text-muted hover:bg-hover/60"
                  )}
                >
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current opacity-45" />
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-8 pb-24 pt-8">
          <ProviderEditor
            key={provider?.id ?? "new"}
            provider={provider}
            onSaved={async (p) => {
              await refresh();
              setSelected(p.id);
            }}
            onDeleted={async () => {
              await refresh();
              setSelected(null);
            }}
          />
          {provider && <ModelList key={`m-${provider.id}`} provider={provider} />}
        </div>
      </section>
    </div>
  );
}

function ProviderEditor({ provider, onSaved, onDeleted }: { provider: ProviderConnection | null; onSaved: (p: ProviderConnection) => void; onDeleted: () => void }) {
  const showToast = useStore((s) => s.showToast);
  const { t } = useI18n();
  const base = useMemo<ProviderDraft>(() => (provider ? providerDraftOf(provider) : emptyProviderDraft()), [provider]);
  const ed = useEditDraft<ProviderDraft>(`provider:${provider?.id ?? "new"}`, base);
  const draft = ed.value;
  const setDraft = ed.set;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [test, setTest] = useState<{ ok: boolean; msg: string } | null>(null);
  const [armed, setArmed] = useState(false);

  async function save() {
    setBusy(true);
    setErr("");
    try {
      const p = await saveProvider(draft, provider);
      ed.clear();
      showToast(provider ? t("models.connSaved") : t("models.connCreated"));
      onSaved(p);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function testConn() {
    if (!provider) return;
    setTest({ ok: true, msg: t("models.testing") });
    try {
      const r = await api<{ models: unknown[] }>(`/api/providers/${provider.id}/remote-models`);
      setTest({ ok: true, msg: r.models.length ? t("models.testOkCount", { count: r.models.length }) : t("models.testOkEmpty") });
    } catch (e) {
      setTest({ ok: false, msg: t("models.testFailHint", { err: (e as Error).message }) });
    }
  }
  async function remove() {
    if (!provider) return;
    if (!armed) return setArmed(true);
    try {
      await api(`/api/providers/${provider.id}`, { method: "DELETE" });
      onDeleted();
    } catch (e) {
      setErr((e as Error).message);
      setArmed(false);
    }
  }

  return (
    <div>
      <div className="mb-8 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{provider ? provider.name : t("models.newConnTitle")}</h1>
          <p className="mt-1 truncate text-sm text-muted">{provider ? (provider.kind === "mock" ? t("models.offlineDemoSection") : provider.baseUrl) : t("models.newConnSubtitle")}</p>
        </div>
        {provider && (
          <Button variant="danger" onClick={remove} onMouseLeave={() => setArmed(false)}>
            <Trash2 size={14} /> {armed ? t("common.confirmDelete") : t("common.delete")}
          </Button>
        )}
      </div>
      {ed.dirty && provider && (
        <div className="-mt-2 mb-6 flex flex-wrap items-center gap-x-3 rounded-2xl bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800 animate-fade">
          <span>{t("common.unsavedNotice")}</span>
          <button className="press rounded-full bg-white px-3 py-0.5 font-medium ring-1 ring-amber-300 hover:ring-amber-500 cursor-pointer" onClick={ed.discard}>
            {t("common.discardChanges")}
          </button>
        </div>
      )}
      <ProviderFields value={draft} onChange={setDraft} existing={provider} />
      {err && <p className="mt-5 text-sm text-red-600">{err}</p>}
      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={save} disabled={busy}>
          {busy && <Loader2 size={15} className="animate-spin" />}
          {provider ? t("common.save") : t("models.createConnBtn")}
        </Button>
        {provider && (
          <Button variant="ghost" onClick={testConn}>
            {t("models.testConnBtn")}
          </Button>
        )}
        {test && <span className={cx("text-sm", test.ok ? "text-muted" : "text-red-600")}>{test.msg}</span>}
      </div>
      {provider && <p className="mt-3 text-xs text-faint">{t("models.testConnNote")}</p>}
    </div>
  );
}

function ModelList({ provider }: { provider: ProviderConnection }) {
  const { models, refresh, showToast } = useStore();
  const { t } = useI18n();
  const mine = models.filter((m) => m.providerId === provider.id);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [newTemp, setNewTemp] = useState<ParamSupport>("unknown");
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const existing = useMemo(() => new Set(mine.map((m) => m.modelId)), [mine]);
  const shown = mine.filter((m) => !q || m.modelId.toLowerCase().includes(q.toLowerCase()) || m.displayName.toLowerCase().includes(q.toLowerCase()));

  const supportLabel = (s: ParamSupport) =>
    s === "supported" ? t("common.supported") : s === "unsupported" ? t("common.unsupported") : t("common.unknown");

  async function add(modelId: string, displayName?: string) {
    setErr("");
    try {
      const r = await api<{ model: ModelConfig; existed: boolean }>("/api/models", { body: { providerId: provider.id, modelId, displayName, temperature: newTemp } });
      await refresh();
      showToast(r.existed ? t("models.existedToast", { name: r.model.displayName }) : t("models.addedToast", { name: r.model.displayName }));
      setNewId("");
      setNewName("");
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function toggle(m: ModelConfig) {
    await api(`/api/models/${m.id}`, { method: "PATCH", body: { enabled: !m.enabled } });
    await refresh();
  }

  return (
    <div className="mt-14">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold tracking-tight">
          {t("models.heading")} <span className="ml-1 text-sm font-normal text-faint">{mine.length}</span>
        </h2>
        <Button variant="ghost" onClick={() => setAdding((v) => !v)}>
          {adding ? <X size={14} /> : <Plus size={14} />} {adding ? t("models.collapse") : t("models.addModelBtn")}
        </Button>
      </div>

      {adding && (
        <div className="mb-8 space-y-5 animate-fade">
          <RemoteModelList provider={provider} existing={existing} onPick={(id, name) => add(id, name !== id ? name : undefined)} />
          <div className="flex items-end gap-4">
            <div className="flex-1">
              <Field label={t("models.manualModelId")}>
                <Input placeholder={t("onboarding.modelIdPlaceholder")} value={newId} onChange={(e) => setNewId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && newId.trim() && add(newId, newName)} />
              </Field>
            </div>
            <div className="w-44">
              <Field label={t("onboarding.displayNameOptional")}>
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} />
              </Field>
            </div>
            <Button variant="ghost" disabled={!newId.trim()} onClick={() => add(newId, newName)}>
              {t("common.add")}
            </Button>
          </div>
          <Field label={t("models.newModelTemp")} hint={t("models.newModelTempHint")}>
            <div className="pt-1">
              <TemperatureSupport value={newTemp} onChange={setNewTemp} />
            </div>
          </Field>
          {err && <p className="text-sm text-red-600">{err}</p>}
        </div>
      )}

      {mine.length > 3 && (
        <div className="mb-3 flex items-center gap-2 text-muted">
          <Search size={14} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("models.searchModels")} className="flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint" />
        </div>
      )}
      {mine.length === 0 && <p className="text-sm text-faint">{t("models.emptyModels")}</p>}
      <div className="-mx-3">
        {shown.map((m) =>
          editing === m.id ? (
            <ModelEditRow key={m.id} m={m} onDone={() => setEditing(null)} />
          ) : (
            <div key={m.id} className={cx("group flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-hover/60", !m.enabled && "opacity-55")}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{m.displayName}</div>
                <div className="truncate text-xs text-muted">
                  <span className="font-mono">{m.modelId}</span> · {t("models.tempInline", { status: supportLabel(m.params.temperature) })}
                </div>
              </div>
              <IconButton label={t("common.edit")} className="opacity-45 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setEditing(m.id)}>
                <Pencil size={13} />
              </IconButton>
              <Toggle on={m.enabled} onChange={() => toggle(m)} label={m.enabled ? t("models.disableTip") : t("models.enableTip")} />
            </div>
          )
        )}
      </div>
    </div>
  );
}

function ModelEditRow({ m, onDone }: { m: ModelConfig; onDone: () => void }) {
  const refresh = useStore((s) => s.refresh);
  const { t } = useI18n();
  const [name, setName] = useState(m.displayName);
  const [temp, setTemp] = useState<ParamSupport>(m.params.temperature);
  const [err, setErr] = useState("");
  async function save() {
    try {
      await api(`/api/models/${m.id}`, { method: "PATCH", body: { displayName: name, temperature: temp } });
      await refresh();
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <div className="space-y-4 rounded-2xl bg-white px-3 py-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)] animate-fade">
      <div className="font-mono text-xs text-muted">{m.modelId}</div>
      <Field label={t("models.displayName")}>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t("onboarding.temperature")}>
        <div className="pt-1">
          <TemperatureSupport value={temp} onChange={setTemp} />
        </div>
      </Field>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={save}>
          {t("common.save")}
        </Button>
        <Button variant="quiet" onClick={onDone}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={onChange}
      className={cx("press relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", on ? "bg-ink" : "bg-line")}
    >
      <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", on ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

export { KINDS };
