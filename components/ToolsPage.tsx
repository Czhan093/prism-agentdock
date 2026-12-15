"use client";
import { useState } from "react";
import { Check, FolderOpen, Globe, Loader2, Plug, Plus, RefreshCw, Search, ShieldCheck, Trash2, FileText, FilePenLine, X } from "lucide-react";
import type { BuiltinToolId, McpServerConfig, ToolsSettings } from "@/core/types";
import { BUILTIN_TOOLS } from "@/core/tools";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { Button, Field, Input, Segmented, cx } from "./ui";

const TOOL_ICON: Record<BuiltinToolId, typeof Search> = {
  "builtin:web_search": Search,
  "builtin:web_fetch": Globe,
  "builtin:read_files": FileText,
  "builtin:write_note": FilePenLine,
};

export function ToolsPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"builtin" | "mcp">("builtin");
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-4 px-6 pt-5 pb-1">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "builtin", label: t("tools.tabBuiltin") },
            { value: "mcp", label: t("tools.tabMcp") },
          ]}
        />
      </div>
      <div key={tab} className="min-h-0 flex-1 overflow-y-auto animate-fade">
        <div className="mx-auto max-w-3xl px-8 pb-24 pt-6">
          {tab === "builtin" ? <BuiltinToolsSection /> : <McpSection />}
        </div>
      </div>
    </div>
  );
}

function BuiltinToolsSection() {
  const { toolsSettings, refresh, showToast, setView } = useStore();
  const { t, builtinTool } = useI18n();
  const [dirInput, setDirInput] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(next: ToolsSettings, toastMsg: string) {
    setSaving(true);
    try {
      await api("/api/settings", { body: { toolsSettings: next } });
      await refresh();
      showToast(toastMsg);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function toggleBuiltin(id: BuiltinToolId) {
    const has = toolsSettings.enabledBuiltins.includes(id);
    const enabledBuiltins = has
      ? toolsSettings.enabledBuiltins.filter((x) => x !== id)
      : [...toolsSettings.enabledBuiltins, id];
    const meta = BUILTIN_TOOLS.find((tool) => tool.id === id);
    const loc = builtinTool(id);
    void save(
      { ...toolsSettings, enabledBuiltins },
      t("tools.toggledToast", { label: loc?.label ?? meta?.label ?? id, state: has ? t("common.disabled") : t("common.enabled") })
    );
  }

  function addDir() {
    const d = dirInput.trim().replace(/^["']|["']$/g, "");
    if (!d) return;
    if (toolsSettings.allowedDirs.includes(d)) {
      setDirInput("");
      return;
    }
    setDirInput("");
    void save({ ...toolsSettings, allowedDirs: [...toolsSettings.allowedDirs, d] }, t("tools.dirAdded"));
  }

  function removeDir(d: string) {
    void save(
      { ...toolsSettings, allowedDirs: toolsSettings.allowedDirs.filter((x) => x !== d) },
      t("tools.dirRemoved")
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{t("tools.builtinTitle")}</h1>
      <p className="mt-1 text-sm text-muted">{t("tools.builtinDesc")}</p>

      <div className="mt-5 flex items-center gap-3 rounded-2xl bg-white px-4 py-3 text-xs text-muted ring-1 ring-black/6">
        <ShieldCheck size={16} className="shrink-0 text-emerald-600" />
        <span className="flex-1">{t("tools.securityRule")}</span>
        <Button variant="quiet" className="shrink-0" onClick={() => setView("assistants")}>
          {t("tools.goAuthorize")}
        </Button>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {BUILTIN_TOOLS.map((tool) => {
          const on = toolsSettings.enabledBuiltins.includes(tool.id);
          const Icon = TOOL_ICON[tool.id];
          const loc = builtinTool(tool.id);
          const label = loc?.label ?? tool.label;
          const summary = loc?.summary ?? tool.summary;
          return (
            <div key={tool.id} className={cx("flex flex-col justify-between rounded-2xl bg-white p-4 ring-1 transition-all", on ? "ring-ink/20 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.08)]" : "ring-black/6 opacity-80")}>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={cx("grid size-8 place-items-center rounded-xl", on ? "bg-ink text-white" : "bg-hover text-muted")}>
                      <Icon size={15} />
                    </span>
                    <span className="text-sm font-semibold">{label}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={label}
                    disabled={saving}
                    onClick={() => toggleBuiltin(tool.id)}
                    className={cx("press relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", on ? "bg-ink" : "bg-line")}
                  >
                    <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", on ? "left-[18px]" : "left-0.5")} />
                  </button>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-muted">{summary}</p>
              </div>
              {tool.needsDirs && on && toolsSettings.allowedDirs.length === 0 && (
                <p className="mt-2.5 text-[11px] text-amber-600">{t("tools.needDirWarning")}</p>
              )}
            </div>
          );
        })}
      </div>

      <section className="mt-10">
        <div className="flex items-center gap-2">
          <FolderOpen size={16} className="text-muted" />
          <h2 className="text-base font-semibold tracking-tight">{t("tools.allowedDirsTitle")}</h2>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">{t("tools.allowedDirsDesc")}</p>

        <div className="mt-4 flex items-center gap-2">
          <Input
            value={dirInput}
            onChange={(e) => setDirInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addDir()}
            placeholder={t("tools.dirPlaceholder")}
          />
          <Button variant="primary" className="shrink-0" disabled={!dirInput.trim() || saving} onClick={addDir}>
            <Plus size={14} /> {t("common.add")}
          </Button>
        </div>

        <div className="mt-4 space-y-1.5">
          {toolsSettings.allowedDirs.length === 0 ? (
            <p className="rounded-2xl bg-hover/50 px-4 py-3 text-xs text-faint">{t("tools.noDirsYet")}</p>
          ) : (
            toolsSettings.allowedDirs.map((d) => (
              <div key={d} className="flex items-center justify-between gap-3 rounded-xl bg-white px-3.5 py-2.5 text-xs ring-1 ring-black/6">
                <span className="min-w-0 flex-1 truncate font-mono text-ink">{d}</span>
                <button
                  type="button"
                  aria-label={t("tools.removeDirAria")}
                  onClick={() => removeDir(d)}
                  className="text-faint hover:text-red-600 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function McpSection() {
  const { mcpServers, refresh, showToast } = useStore();
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<"http" | "stdio">("http");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState("");

  async function addServer() {
    setErr("");
    setBusyId("new");
    try {
      const args = argsText.trim() ? argsText.trim().split(/\s+/) : [];
      const created = await api<McpServerConfig>("/api/mcp", {
        body: { name, transport, url, command, args, enabled: true },
      });
      setName("");
      setUrl("");
      setCommand("");
      setArgsText("");
      setAdding(false);
      await refresh();
      showToast(t("tools.mcpAddedToast", { name: created.name }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function discover(srv: McpServerConfig) {
    setBusyId(srv.id);
    try {
      const r = await api<{ tools: unknown[] }>(`/api/mcp/${srv.id}/discover`, { method: "POST", body: {} });
      await refresh();
      showToast(t("tools.mcpDiscoveredToast", { name: srv.name, count: r.tools.length }));
    } catch (e) {
      await refresh();
      showToast((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function toggleEnabled(srv: McpServerConfig) {
    await api(`/api/mcp/${srv.id}`, {
      method: "PUT",
      body: { name: srv.name, transport: srv.transport, url: srv.url, command: srv.command, args: srv.args, enabled: !srv.enabled },
    });
    await refresh();
    showToast(t("tools.mcpToggledToast", { name: srv.name, state: srv.enabled ? t("common.disabled") : t("common.enabled") }));
  }

  async function remove(srv: McpServerConfig) {
    await api(`/api/mcp/${srv.id}`, { method: "DELETE" });
    await refresh();
    showToast(t("tools.mcpDeletedToast", { name: srv.name }));
  }

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("tools.mcpTitle")}</h1>
          <p className="mt-1 text-sm text-muted">{t("tools.mcpDesc")}</p>
        </div>
        <Button variant="primary" className="shrink-0" onClick={() => { setAdding((v) => !v); setErr(""); }}>
          <Plus size={14} /> {t("tools.addPluginBtn")}
        </Button>
      </div>

      {adding && (
        <div className="mt-6 rounded-2xl bg-white p-5 ring-1 ring-black/10 space-y-5 animate-fade">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">{t("tools.newPluginTitle")}</span>
            <Segmented
              value={transport}
              onChange={setTransport}
              options={[
                { value: "http", label: t("tools.transportHttp") },
                { value: "stdio", label: t("tools.transportStdio") },
              ]}
            />
          </div>
          <Field label={t("tools.pluginName")}>
            <Input placeholder={t("tools.pluginNamePlaceholder")} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          {transport === "http" ? (
            <Field label={t("tools.mcpUrl")} hint={t("tools.mcpUrlHint")}>
              <Input placeholder="http://127.0.0.1:8080/mcp" value={url} onChange={(e) => setUrl(e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label={t("tools.mcpCommand")} hint={t("tools.mcpCommandHint")}>
                <Input placeholder="npx" value={command} onChange={(e) => setCommand(e.target.value)} />
              </Field>
              <Field label={t("tools.mcpArgs")} hint={t("tools.mcpArgsHint")}>
                <Input placeholder="-y @modelcontextprotocol/server-..." value={argsText} onChange={(e) => setArgsText(e.target.value)} />
              </Field>
            </>
          )}
          {err && <p className="text-xs text-red-600">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAdding(false)}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={busyId === "new" || !name.trim()} onClick={addServer}>
              {busyId === "new" && <Loader2 size={14} className="animate-spin" />}
              {t("tools.savePlugin")}
            </Button>
          </div>
        </div>
      )}

      <div className="mt-6 space-y-3">
        {mcpServers.length === 0 && !adding && (
          <div className="rounded-2xl bg-white px-6 py-10 text-center ring-1 ring-black/6">
            <Plug size={24} className="mx-auto text-faint" />
            <p className="mt-3 text-sm font-medium">{t("tools.noPluginsTitle")}</p>
            <p className="mt-1 text-xs text-muted">{t("tools.noPluginsDesc")}</p>
          </div>
        )}
        {mcpServers.map((srv) => (
          <div key={srv.id} className="rounded-2xl bg-white p-4 ring-1 ring-black/6">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">{srv.name}</span>
                  <span className="rounded-full bg-hover px-2 py-0.5 text-[11px] text-muted">{srv.transport === "http" ? "HTTP" : "Stdio"}</span>
                  {srv.tools.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">
                      <Check size={10} /> {t("tools.toolsCount", { count: srv.tools.length })}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate font-mono text-xs text-faint">
                  {srv.transport === "http" ? srv.url : `${srv.command} ${srv.args.join(" ")}`}
                </p>
              </div>
              <Button variant="ghost" className="h-8 text-xs" disabled={busyId === srv.id} onClick={() => discover(srv)}>
                {busyId === srv.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                {t("tools.refreshTools")}
              </Button>
              <button
                type="button"
                role="switch"
                aria-checked={srv.enabled}
                aria-label={t("tools.enableServerAria", { name: srv.name })}
                onClick={() => toggleEnabled(srv)}
                className={cx("press relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", srv.enabled ? "bg-ink" : "bg-line")}
              >
                <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", srv.enabled ? "left-[18px]" : "left-0.5")} />
              </button>
              <button type="button" aria-label={t("tools.deletePluginAria")} onClick={() => remove(srv)} className="text-faint hover:text-red-600 cursor-pointer">
                <Trash2 size={14} />
              </button>
            </div>
            {srv.lastError && <p className="mt-2 text-xs text-red-600">{t("tools.lastError", { err: srv.lastError })}</p>}
            {srv.tools.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                {srv.tools.map((tool) => (
                  <span key={tool.name} title={tool.description} className="rounded-full bg-hover/70 px-2.5 py-0.5 font-mono text-[11px] text-muted">
                    {tool.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
