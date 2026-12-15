"use client";
import { useState } from "react";
import { KeyRound, Loader2, X } from "lucide-react";
import type { ProviderConnection } from "@/core/types";
import { requiresKnownApiKey } from "@/core/connection-presets";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { Button, cx } from "./ui";

/** 需要密钥但本次运行尚未加载（密钥只在内存中，重启后需要重新填写） */
export const needsKey = (p: ProviderConnection | undefined | null) => !!p && requiresKnownApiKey(p) && !p.hasSecret;

/** 就地填写密钥：默认只保存在本机内存；桌面版可勾选系统 DPAPI 加密记住 */
export function KeyInput({ provider, onDone, autoFocus }: { provider: ProviderConnection; onDone?: () => void; autoFocus?: boolean }) {
  const { refresh, showToast, vaultAvailable } = useStore();
  const { t } = useI18n();
  const [key, setKey] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function save() {
    if (!key.trim()) return;
    setBusy(true);
    setErr("");
    try {
      await api(`/api/providers/${provider.id}`, {
        method: "PATCH",
        body: { apiKey: key.trim(), ...(vaultAvailable ? { remember } : {}) },
      });
      setKey("");
      await refresh();
      showToast(remember && vaultAvailable ? t("key.rememberedToast", { name: provider.name }) : t("key.loadedToast", { name: provider.name }));
      onDone?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const placeholder = t("key.placeholder", { name: provider.name });
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <input
        type="password"
        autoComplete="off"
        autoFocus={autoFocus}
        aria-label={placeholder}
        placeholder={placeholder}
        value={key}
        onChange={(e) => setKey(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void save()}
        className="h-8 min-w-0 flex-1 rounded-full bg-white px-3 text-[13px] outline-none ring-1 ring-line focus:ring-ink/40"
      />
      {vaultAvailable && (
        <label className="inline-flex items-center gap-1.5 text-xs text-amber-900 cursor-pointer select-none">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-3.5 accent-ink cursor-pointer" />
          {t("key.remember")}
        </label>
      )}
      <Button variant="ghost" className="h-8" disabled={!key.trim() || busy} onClick={save}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : null}
        {t("key.loadBtn")}
      </Button>
      {err && <span className="w-full text-xs text-red-600">{err}</span>}
    </div>
  );
}

/** 启动后集中提示：被助手或对话使用、且需要密钥的连接 */
export function MissingKeysBanner() {
  const { providers, agents, conversations, setView, view, activeId } = useStore();
  const { t } = useI18n();
  const [hidden, setHidden] = useState(false);
  const used = new Set([...agents.map((a) => a.providerId), ...conversations.map((c) => c.snapshot.providerId)]);
  // 聊天页里当前对话的连接已在输入框上方就地提示，这里不再重复
  const inline = view === "chat" ? conversations.find((c) => c.id === activeId)?.snapshot.providerId : undefined;
  const missing = providers.filter((p) => used.has(p.id) && needsKey(p) && p.id !== inline);
  if (hidden || missing.length === 0) return null;
  return (
    <div role="status" className="flex items-start gap-3 bg-amber-50 px-5 py-2.5 text-[13px] text-amber-900 animate-fade">
      <KeyRound size={15} className="mt-1.5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="pt-1">
          {t("key.bannerText")}
          <button className="press ml-2 rounded-full bg-white/80 px-2.5 py-0.5 font-medium ring-1 ring-amber-300 hover:ring-amber-500 cursor-pointer" onClick={() => setView("models")}>
            {t("key.manageInModels")}
          </button>
        </div>
        {missing.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2">
            <span className="w-32 shrink-0 truncate font-medium">{p.name}</span>
            <KeyInput provider={p} />
          </div>
        ))}
      </div>
      <button aria-label={t("key.hideOnce")} title={t("key.hideOnce")} className={cx("press mt-1 text-amber-700 hover:text-amber-900 cursor-pointer")} onClick={() => setHidden(true)}>
        <X size={15} />
      </button>
    </div>
  );
}
