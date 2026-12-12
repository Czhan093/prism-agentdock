"use client";
import { useState } from "react";
import { Check, FolderOpen, Globe, Loader2, Plug, Plus, RefreshCw, Search, ShieldCheck, Trash2, FileText, FilePenLine, X } from "lucide-react";
import type { BuiltinToolId, McpServerConfig, ToolsSettings } from "@/core/types";
import { BUILTIN_TOOLS } from "@/core/tools";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Button, Field, Input, Segmented, cx } from "./ui";

const TOOL_ICON: Record<BuiltinToolId, typeof Search> = {
  "builtin:web_search": Search,
  "builtin:web_fetch": Globe,
  "builtin:read_files": FileText,
  "builtin:write_note": FilePenLine,
};

export function ToolsPage() {
  const [tab, setTab] = useState<"builtin" | "mcp">("builtin");
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-4 px-6 pt-5 pb-1">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "builtin", label: "内置工具（开箱即用）" },
            { value: "mcp", label: "MCP 扩展插件" },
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
    const meta = BUILTIN_TOOLS.find((t) => t.id === id);
    void save({ ...toolsSettings, enabledBuiltins }, `${meta?.label ?? "工具"}已${has ? "关闭" : "开启"}`);
  }

  function addDir() {
    const d = dirInput.trim().replace(/^["']|["']$/g, "");
    if (!d) return;
    if (toolsSettings.allowedDirs.includes(d)) {
      setDirInput("");
      return;
    }
    setDirInput("");
    void save({ ...toolsSettings, allowedDirs: [...toolsSettings.allowedDirs, d] }, "已添加授权文件夹");
  }

  function removeDir(d: string) {
    void save(
      { ...toolsSettings, allowedDirs: toolsSettings.allowedDirs.filter((x) => x !== d) },
      "已移出授权文件夹"
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">内置工具</h1>
      <p className="mt-1 text-sm text-muted">
        先在这里打开你想提供的能力，再到“助手”页为不同助手分别勾选授权。这样研究员可以查资料、整理员可以读本地文件，在群聊里真正分头干活。
      </p>

      <div className="mt-5 flex items-center gap-3 rounded-2xl bg-white px-4 py-3 text-xs text-muted ring-1 ring-black/6">
        <ShieldCheck size={16} className="shrink-0 text-emerald-600" />
        <span className="flex-1">安全规则：默认不给助手任何权限；新增或刚开启的工具不会自动授权给已有助手，必须由你手动勾选。</span>
        <Button variant="quiet" className="shrink-0" onClick={() => setView("assistants")}>
          去给助手授权
        </Button>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {BUILTIN_TOOLS.map((t) => {
          const on = toolsSettings.enabledBuiltins.includes(t.id);
          const Icon = TOOL_ICON[t.id];
          return (
            <div key={t.id} className={cx("flex flex-col justify-between rounded-2xl bg-white p-4 ring-1 transition-all", on ? "ring-ink/20 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.08)]" : "ring-black/6 opacity-80")}>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={cx("grid size-8 place-items-center rounded-xl", on ? "bg-ink text-white" : "bg-hover text-muted")}>
                      <Icon size={15} />
                    </span>
                    <span className="text-sm font-semibold">{t.label}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={t.label}
                    disabled={saving}
                    onClick={() => toggleBuiltin(t.id)}
                    className={cx("press relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", on ? "bg-ink" : "bg-line")}
                  >
                    <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", on ? "left-[18px]" : "left-0.5")} />
                  </button>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-muted">{t.summary}</p>
              </div>
              {t.needsDirs && on && toolsSettings.allowedDirs.length === 0 && (
                <p className="mt-2.5 text-[11px] text-amber-600">提示：需要在下方添加至少 1 个授权文件夹后才能读写文件。</p>
              )}
            </div>
          );
        })}
      </div>

      <section className="mt-10">
        <div className="flex items-center gap-2">
          <FolderOpen size={16} className="text-muted" />
          <h2 className="text-base font-semibold tracking-tight">允许访问的本地文件夹</h2>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          使用“读取本地文件”或“保存本地文档”时，助手只能访问下面列出的文件夹及其子目录，绝不会触碰电脑上的其他位置，也禁止写入可执行程序。
        </p>

        <div className="mt-4 flex items-center gap-2">
          <Input
            value={dirInput}
            onChange={(e) => setDirInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addDir()}
            placeholder="粘贴本地文件夹路径，例如 C:\Users\你的名字\Documents\项目资料"
          />
          <Button variant="primary" className="shrink-0" disabled={!dirInput.trim() || saving} onClick={addDir}>
            <Plus size={14} /> 添加
          </Button>
        </div>

        <div className="mt-4 space-y-1.5">
          {toolsSettings.allowedDirs.length === 0 ? (
            <p className="rounded-2xl bg-hover/50 px-4 py-3 text-xs text-faint">还没有添加授权文件夹。不需要让助手读写本机文件时可以留空。</p>
          ) : (
            toolsSettings.allowedDirs.map((d) => (
              <div key={d} className="flex items-center justify-between gap-3 rounded-xl bg-white px-3.5 py-2.5 text-xs ring-1 ring-black/6">
                <span className="min-w-0 flex-1 truncate font-mono text-ink">{d}</span>
                <button
                  type="button"
                  aria-label="移除文件夹"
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
      showToast(`已添加 MCP 插件「${created.name}」，点“刷新工具”即可加载工具列表`);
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
      showToast(`「${srv.name}」连接成功，发现 ${r.tools.length} 个工具`);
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
    showToast(`「${srv.name}」已${srv.enabled ? "停用" : "启用"}`);
  }

  async function remove(srv: McpServerConfig) {
    await api(`/api/mcp/${srv.id}`, { method: "DELETE" });
    await refresh();
    showToast(`已删除 MCP 插件「${srv.name}」`);
  }

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">MCP 扩展插件</h1>
          <p className="mt-1 text-sm text-muted">
            接入标准的 MCP（Model Context Protocol）服务，给助手扩展数据库、笔记软件、代码仓或企业接口等外部能力。新添加的插件默认不授权给任何助手。
          </p>
        </div>
        <Button variant="primary" className="shrink-0" onClick={() => { setAdding((v) => !v); setErr(""); }}>
          <Plus size={14} /> 添加插件
        </Button>
      </div>

      {adding && (
        <div className="mt-6 rounded-2xl bg-white p-5 ring-1 ring-black/10 space-y-5 animate-fade">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">新增 MCP 插件</span>
            <Segmented
              value={transport}
              onChange={setTransport}
              options={[
                { value: "http", label: "HTTP 服务地址" },
                { value: "stdio", label: "本地命令 (Stdio)" },
              ]}
            />
          </div>
          <Field label="插件名称">
            <Input placeholder="例如：Notion 知识库 / 本地 Git 工具" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          {transport === "http" ? (
            <Field label="MCP 服务地址" hint="远程服务需 HTTPS；本机服务可用 http://127.0.0.1:端口/mcp">
              <Input placeholder="http://127.0.0.1:8080/mcp" value={url} onChange={(e) => setUrl(e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label="启动命令" hint="例如 npx、node 或 python">
                <Input placeholder="npx" value={command} onChange={(e) => setCommand(e.target.value)} />
              </Field>
              <Field label="命令参数（空格分隔）" hint="例如 -y @modelcontextprotocol/server-everything">
                <Input placeholder="-y @modelcontextprotocol/server-..." value={argsText} onChange={(e) => setArgsText(e.target.value)} />
              </Field>
            </>
          )}
          {err && <p className="text-xs text-red-600">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAdding(false)}>取消</Button>
            <Button variant="primary" disabled={busyId === "new" || !name.trim()} onClick={addServer}>
              {busyId === "new" && <Loader2 size={14} className="animate-spin" />}
              保存插件
            </Button>
          </div>
        </div>
      )}

      <div className="mt-6 space-y-3">
        {mcpServers.length === 0 && !adding && (
          <div className="rounded-2xl bg-white px-6 py-10 text-center ring-1 ring-black/6">
            <Plug size={24} className="mx-auto text-faint" />
            <p className="mt-3 text-sm font-medium">还没有添加 MCP 插件</p>
            <p className="mt-1 text-xs text-muted">如果你只需要联网查资料、读网页或读写本地文档，直接用上一页的“内置工具”就足够了。</p>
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
                      <Check size={10} /> {srv.tools.length} 个工具
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate font-mono text-xs text-faint">
                  {srv.transport === "http" ? srv.url : `${srv.command} ${srv.args.join(" ")}`}
                </p>
              </div>
              <Button variant="ghost" className="h-8 text-xs" disabled={busyId === srv.id} onClick={() => discover(srv)}>
                {busyId === srv.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                刷新工具
              </Button>
              <button
                type="button"
                role="switch"
                aria-checked={srv.enabled}
                aria-label={`启用 ${srv.name}`}
                onClick={() => toggleEnabled(srv)}
                className={cx("press relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300 cursor-pointer", srv.enabled ? "bg-ink" : "bg-line")}
              >
                <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all duration-300", srv.enabled ? "left-[18px]" : "left-0.5")} />
              </button>
              <button type="button" aria-label="删除插件" onClick={() => remove(srv)} className="text-faint hover:text-red-600 cursor-pointer">
                <Trash2 size={14} />
              </button>
            </div>
            {srv.lastError && <p className="mt-2 text-xs text-red-600">上次连接失败：{srv.lastError}</p>}
            {srv.tools.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                {srv.tools.map((t) => (
                  <span key={t.name} title={t.description} className="rounded-full bg-hover/70 px-2.5 py-0.5 font-mono text-[11px] text-muted">
                    {t.name}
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
