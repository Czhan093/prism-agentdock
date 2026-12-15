"use client";
import { useEffect, useState } from "react";
import { requiresKnownApiKey } from "@/core/connection-presets";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n, type Locale } from "@/lib/i18n";
import { Button, cx } from "./ui";
import { DataSettings } from "./DataSettings";

type Sub = "general" | "data" | "usage" | "logs";

export function SettingsPage() {
  const { t } = useI18n();
  const [sub, setSub] = useState<Sub>("general");
  const item = (on: boolean) => cx("press block w-full rounded-xl px-3 py-2 text-left text-sm cursor-pointer", on ? "bg-white font-medium shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "text-muted hover:bg-hover/70 hover:text-ink");
  return (
    <div className="flex h-full">
      <aside className="w-56 shrink-0 px-3 pt-6">
        <h2 className="mb-3 px-3 text-[15px] font-semibold tracking-tight">{t("settings.title")}</h2>
        <button className={item(sub === "general")} onClick={() => setSub("general")}>{t("settings.general")}</button>
        <button className={item(sub === "data")} onClick={() => setSub("data")}>{t("settings.data")}</button>
        <button className={item(sub === "usage")} onClick={() => setSub("usage")}>{t("settings.usage")}</button>
        <button className={item(sub === "logs")} onClick={() => setSub("logs")}>{t("settings.logs")}</button>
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
  const { t, locale, setLocale, locales } = useI18n();
  const [savingUtil, setSavingUtil] = useState(false);
  const [clearingKeys, setClearingKeys] = useState(false);
  const missingKeys = providers.filter((p) => requiresKnownApiKey(p) && !p.hasSecret);
  const rememberedProviders = providers.filter((p) => p.remembered);
  const enabledModels = models.filter((m) => m.enabled);
  const sep = t("common.listSep");

  async function saveUtilityModel(id: string) {
    setSavingUtil(true);
    try {
      await api("/api/settings", { body: { utilityModelConfigId: id || null } });
      await refresh();
      showToast(id ? t("settings.utilitySetToast") : t("settings.utilityResetToast"));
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
      showToast(t("settings.clearedRememberedToast"));
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setClearingKeys(false);
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{t("settings.general")}</h1>
      <dl className="mt-8 space-y-6 text-sm">
        <Row label={t("settings.language")}>
          <div>
            <select
              aria-label={t("settings.language")}
              value={locale}
              onChange={(e) => {
                const next = e.target.value as Locale;
                void setLocale(next);
              }}
              className="w-full max-w-xs cursor-pointer rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink"
            >
              {locales.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeLabel}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-muted">{t("settings.languageHint")}</p>
          </div>
        </Row>
        <Row label={t("settings.overview")}>
          {t("settings.overviewText", {
            providers: providers.length,
            models: models.length,
            agents: agents.length,
            personas: personas.length,
            builtins: toolsSettings.enabledBuiltins.length,
            mcp: mcpServers.length,
          })}
        </Row>
        <Row label={t("settings.utilityModel")}>
          <div>
            <select
              aria-label={t("settings.utilityModel")}
              disabled={savingUtil}
              value={utilityModelConfigId ?? ""}
              onChange={(e) => void saveUtilityModel(e.target.value)}
              className="w-full max-w-md cursor-pointer rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-ink"
            >
              <option value="">{t("settings.utilityFollowCurrent")}</option>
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
            <p className="mt-1.5 text-xs text-muted">{t("settings.utilityHint")}</p>
          </div>
        </Row>
        <Row label={t("settings.apiKeys")}>
          <div>
            <p>
              {t("settings.apiKeysBase")}
              {vaultAvailable ? t("settings.apiKeysVaultYes") : t("settings.apiKeysVaultNo")}
            </p>
            {rememberedProviders.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-emerald-700">
                  {t("settings.rememberedCount", { count: rememberedProviders.length, names: rememberedProviders.map((p) => p.name).join(sep) })}
                </span>
                <Button variant="quiet" className="h-7 text-xs" disabled={clearingKeys} onClick={clearRemembered}>
                  {t("settings.clearRememberedBtn")}
                </Button>
              </div>
            )}
            {missingKeys.length > 0 && (
              <div className="mt-1.5 text-xs text-amber-600">
                {t("settings.missingKeysLabel", { names: missingKeys.map((p) => p.name).join(sep) })}
              </div>
            )}
          </div>
        </Row>
        <Row label={t("settings.toolsSummary")}>
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {t("settings.toolsSummaryText", {
                builtins: toolsSettings.enabledBuiltins.length,
                mcp: mcpServers.filter((s) => s.enabled).length,
                dirs: toolsSettings.allowedDirs.length,
              })}
            </span>
            <Button variant="quiet" className="h-7 text-xs" onClick={() => setView("tools")}>
              {t("settings.goTools")}
            </Button>
          </div>
        </Row>
        <Row label={t("settings.localData")}>{t("settings.localDataDesc")}</Row>
        <Row label={t("settings.cloudScope")}>{t("settings.cloudScopeDesc")}</Row>
      </dl>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-6">
      <dt className="w-28 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 leading-relaxed">{children}</dd>
    </div>
  );
}

function UsageView() {
  const { t } = useI18n();
  const [rows, setRows] = useState<{ model: string; runs: number; input: number; output: number; actualRuns: number }[] | null>(null);
  useEffect(() => {
    void api<typeof rows>("/api/usage").then(setRows);
  }, []);
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{t("usage.title")}</h1>
      {!rows ? (
        <p className="mt-6 text-sm text-faint">{t("common.loading")}</p>
      ) : !rows.length ? (
        <p className="mt-6 text-sm text-faint">{t("usage.empty")}</p>
      ) : (
        <>
          <table className="mt-8 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-faint">
                <th className="pb-3 font-normal">{t("usage.colModel")}</th>
                <th className="pb-3 text-right font-normal">{t("usage.colRuns")}</th>
                <th className="pb-3 text-right font-normal">{t("usage.colInput")}</th>
                <th className="pb-3 text-right font-normal">{t("usage.colOutput")}</th>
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
            {t("usage.estimateNote", { count: rows.reduce((s, r) => s + r.runs - r.actualRuns, 0) })}
          </p>
        </>
      )}
    </div>
  );
}

type RunRow = Record<string, string | number | null>;

function Logs() {
  const { t, fmtDateTime } = useI18n();
  const [data, setData] = useState<{ runs: RunRow[]; desktop: string[] | null } | null>(null);
  useEffect(() => {
    void api<typeof data>("/api/logs").then(setData);
  }, []);
  const statusLabel = (s: string) => {
    switch (s) {
      case "complete": return t("logs.status.complete");
      case "cancelled": return t("logs.status.cancelled");
      case "error": return t("logs.status.error");
      case "interrupted": return t("logs.status.interrupted");
      case "running": return t("logs.status.running");
      default: return s;
    }
  };
  if (!data) return <p className="text-sm text-faint">{t("common.loading")}</p>;
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{t("logs.title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("logs.subtitle")}</p>
      <div className="mt-6 -mx-3">
        {data.runs.length === 0 && <p className="px-3 text-sm text-faint">{t("usage.empty")}</p>}
        {data.runs.map((r) => (
          <div key={String(r.id)} className="flex items-baseline gap-4 rounded-xl px-3 py-2 text-[13px] hover:bg-hover/60">
            <span className="w-40 shrink-0 tabular-nums text-faint">{fmtDateTime(String(r.createdAt))}</span>
            <span className={cx("w-20 shrink-0", r.status === "error" ? "text-red-600" : r.status === "interrupted" ? "text-amber-600" : "text-muted")}>{statusLabel(String(r.status))}</span>
            <span className="min-w-0 flex-1 truncate">
              {r.assistant ?? "—"} · {r.conversation ?? t("logs.deletedConv")} <span className="text-faint">· {r.model}</span>
              {r.error && <span className="block truncate text-xs text-red-600">{r.error}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-faint">
              {r.input ?? "?"} → {r.output ?? "?"}
              {r.source !== "actual" && " *"}
            </span>
          </div>
        ))}
      </div>
      {data.runs.length > 0 && <p className="mt-2 text-xs text-faint">{t("logs.estimateFootnote")}</p>}
      <h2 className="mt-12 text-lg font-semibold tracking-tight">{t("logs.desktopHeading")}</h2>
      {data.desktop ? (
        <pre className="mt-3 max-h-80 overflow-auto rounded-2xl bg-hover/60 p-4 text-xs leading-relaxed text-muted">{data.desktop.join("\n")}</pre>
      ) : (
        <p className="mt-2 text-sm text-faint">{t("logs.noDesktopLogs")}</p>
      )}
    </div>
  );
}
