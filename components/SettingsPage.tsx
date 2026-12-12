"use client";
import { useEffect, useState } from "react";
import { requiresKnownApiKey } from "@/core/connection-presets";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Button, cx } from "./ui";
import { DataSettings } from "./DataSettings";

type Sub = "general" | "data" | "usage" | "logs";

export function SettingsPage() {
  const [sub, setSub] = useState<Sub>("general");
  const item = (on: boolean) => cx("press block w-full rounded-xl px-3 py-2 text-left text-sm cursor-pointer", on ? "bg-white font-medium shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "text-muted hover:bg-hover/70 hover:text-ink");
  return (
    <div className="flex h-full">
      <aside className="w-56 shrink-0 px-3 pt-6">
        <h2 className="mb-3 px-3 text-[15px] font-semibold tracking-tight">设置</h2>
        <button className={item(sub === "general")} onClick={() => setSub("general")}>通用</button>
        <button className={item(sub === "data")} onClick={() => setSub("data")}>数据与备份</button>
        <button className={item(sub === "usage")} onClick={() => setSub("usage")}>用量</button>
        <button className={item(sub === "logs")} onClick={() => setSub("logs")}>日志</button>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto">
        <div key={sub} className="mx-auto max-w-3xl px-8 pb-24 pt-8 animate-fade">
          {sub === "general" && <General />}
          {sub === "usage" && <UsageView />}
          {sub === "logs" && <Logs />}
          {sub === "data" && <DataSettings />}
        </div>
      </section>
    </div>
  );
}

function General() {
  const { providers, models, agents, personas, utilityModelConfigId, vaultAvailable, toolsSettings, mcpServers, refresh, showToast, setView } = useStore();
  const [savingUtil, setSavingUtil] = useState(false);
  const [clearingKeys, setClearingKeys] = useState(false);
  const missingKeys = providers.filter((p) => requiresKnownApiKey(p) && !p.hasSecret);
  const rememberedProviders = providers.filter((p) => p.remembered);
  const enabledModels = models.filter((m) => m.enabled);

  async function saveUtilityModel(id: string) {
    setSavingUtil(true);
    try {
      await api("/api/settings", { body: { utilityModelConfigId: id || null } });
      await refresh();
      showToast(id ? "已设置专用辅助模型（将用于记忆整理与 AI 交接摘要）" : "已恢复为跟随当前对话模型");
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSavingUtil(false);
    }
  }

  async function clearRemembered() {
    setClearingKeys(true);
    try {
      await api("/api/secrets", { method: "DELETE" });
      await refresh();
      showToast("已清除全部系统加密记住的密钥（本次运行中仍保留在内存，重启后需重新填写）");
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setClearingKeys(false);
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">通用</h1>
      <dl className="mt-8 space-y-6 text-sm">
        <Row label="配置概览">
          {providers.length} 个 API 连接 · {models.length} 个模型 · {agents.length} 个助手 · {personas.length} 个自定义人格 · {toolsSettings.enabledBuiltins.length} 个内置工具 · {mcpServers.length} 个 MCP 插件
        </Row>
        <Row label="专用辅助模型">
          <div>
            <select
              aria-label="专用辅助模型"
              disabled={savingUtil}
              value={utilityModelConfigId ?? ""}
              onChange={(e) => void saveUtilityModel(e.target.value)}
              className="w-full max-w-md cursor-pointer rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink"
            >
              <option value="">跟随当前对话模型（默认）</option>
              {providers.map((p) => {
                const ms = enabledModels.filter((m) => m.providerId === p.id);
                if (!ms.length) return null;
                return (
                  <optgroup key={p.id} label={p.name}>
                    {ms.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                        {m.displayName !== m.modelId ? ` (${m.modelId})` : ""}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
            <p className="mt-1.5 text-xs text-muted">
              用于后台整理长期记忆和“AI 一键提炼交接摘要”。建议选一个便宜、快速的模型（如 DeepSeek、4o-mini 或本地 Ollama）以节省主模型费用。
            </p>
          </div>
        </Row>
        <Row label="API 密钥">
          <div>
            <p>
              默认只保存在本次运行的内存中，不写入数据库或备份文件。
              {vaultAvailable ? "在 Windows 桌面版中，可在“模型与 API”里按连接勾选“加密记住”（由系统 DPAPI 加密保护）。" : "仅 Windows 桌面版支持勾选系统加密记住。"}
            </p>
            {rememberedProviders.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-emerald-700">已加密记住 {rememberedProviders.length} 个连接：{rememberedProviders.map((p) => p.name).join("、")}</span>
                <Button variant="quiet" className="h-7 text-xs" disabled={clearingKeys} onClick={clearRemembered}>
                  清除全部已记住密钥
                </Button>
              </div>
            )}
            {missingKeys.length > 0 && <div className="mt-1.5 text-xs text-amber-600">当前未加载密钥：{missingKeys.map((p) => p.name).join("、")}</div>}
          </div>
        </Row>
        <Row label="工具与插件">
          <div className="flex flex-wrap items-center gap-2">
            <span>已启用 {toolsSettings.enabledBuiltins.length} 个内置工具、{mcpServers.filter((s) => s.enabled).length} 个 MCP 插件，授权目录 {toolsSettings.allowedDirs.length} 个。</span>
            <Button variant="quiet" className="h-7 text-xs" onClick={() => setView("tools")}>
              前往“工具”管理
            </Button>
          </div>
        </Row>
        <Row label="本地数据">对话、助手、人格与记忆都保存在本机数据库中。便携版位于程序旁的 user-data 文件夹，安装版位于系统用户数据目录。</Row>
        <Row label="云端发送范围">调用云端模型时，助手人格、对话内容、你选中的记忆、交接资料和工具返回结果会发送到对应连接的 Base URL。</Row>
      </dl>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-6">
      <dt className="w-24 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 leading-relaxed">{children}</dd>
    </div>
  );
}

function UsageView() {
  const [rows, setRows] = useState<{ model: string; runs: number; input: number; output: number; actualRuns: number }[] | null>(null);
  useEffect(() => {
    void api<typeof rows>("/api/usage").then(setRows);
  }, []);
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">用量</h1>
      {!rows ? (
        <p className="mt-6 text-sm text-faint">加载中…</p>
      ) : !rows.length ? (
        <p className="mt-6 text-sm text-faint">还没有请求记录。</p>
      ) : (
        <>
          <table className="mt-8 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-faint">
                <th className="pb-3 font-normal">模型</th>
                <th className="pb-3 text-right font-normal">请求</th>
                <th className="pb-3 text-right font-normal">输入 tokens</th>
                <th className="pb-3 text-right font-normal">输出 tokens</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.model}>
                  <td className="py-2">{r.model}</td>
                  <td className="py-2 text-right tabular-nums">{r.runs}</td>
                  <td className="py-2 text-right tabular-nums">{r.input.toLocaleString()}</td>
                  <td className="py-2 text-right tabular-nums">{r.output.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-5 text-xs leading-relaxed text-faint">
            {rows.reduce((s, r) => s + r.runs - r.actualRuns, 0)} 次请求的用量为本地估算或未知，不等同于提供商账单。费用换算需要价格表，暂未内置。
          </p>
        </>
      )}
    </div>
  );
}

type RunRow = Record<string, string | number | null>;
const STATUS: Record<string, string> = { complete: "完成", cancelled: "已停止", error: "错误", interrupted: "中断", running: "进行中" };

function Logs() {
  const [data, setData] = useState<{ runs: RunRow[]; desktop: string[] | null } | null>(null);
  useEffect(() => {
    void api<typeof data>("/api/logs").then(setData);
  }, []);
  if (!data) return <p className="text-sm text-faint">加载中…</p>;
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">日志</h1>
      <p className="mt-1 text-sm text-muted">最近的请求记录，不包含消息内容。</p>
      <div className="mt-6 -mx-3">
        {data.runs.length === 0 && <p className="px-3 text-sm text-faint">还没有请求记录。</p>}
        {data.runs.map((r) => (
          <div key={String(r.id)} className="flex items-baseline gap-4 rounded-xl px-3 py-2 text-[13px] hover:bg-hover/60">
            <span className="w-36 shrink-0 tabular-nums text-faint">{new Date(String(r.createdAt)).toLocaleString()}</span>
            <span className={cx("w-14 shrink-0", r.status === "error" ? "text-red-600" : r.status === "interrupted" ? "text-amber-600" : "text-muted")}>{STATUS[String(r.status)] ?? r.status}</span>
            <span className="min-w-0 flex-1 truncate">
              {r.assistant ?? "—"} · {r.conversation ?? "已删除的会话"} <span className="text-faint">· {r.model}</span>
              {r.error && <span className="block truncate text-xs text-red-600">{r.error}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-faint">
              {r.input ?? "?"} → {r.output ?? "?"}
              {r.source !== "actual" && " *"}
            </span>
          </div>
        ))}
      </div>
      {data.runs.length > 0 && <p className="mt-2 text-xs text-faint">* 本地估算或未知用量</p>}
      <h2 className="mt-12 text-lg font-semibold tracking-tight">桌面日志</h2>
      {data.desktop ? (
        <pre className="mt-3 max-h-80 overflow-auto rounded-2xl bg-hover/60 p-4 text-xs leading-relaxed text-muted">{data.desktop.join("\n")}</pre>
      ) : (
        <p className="mt-2 text-sm text-faint">浏览器开发模式下没有桌面日志。</p>
      )}
    </div>
  );
}
