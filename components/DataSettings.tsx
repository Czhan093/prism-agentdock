"use client";
import { useEffect, useRef, useState } from "react";
import { Download, Loader2, RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { api } from "@/lib/api";
import { flushDrafts } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { Button, cx } from "./ui";

interface BackupInfo {
  name: string;
  kind: "manual" | "imported" | "pre-restore" | "pre-upgrade";
  size: number;
  createdAt: string;
  version: number | null;
  conversations: number | null;
  messages: number | null;
  assistants: number | null;
  valid: boolean;
  problem?: string;
}
const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** 设置 → 数据：备份、导出、导入与恢复。API 密钥只在内存中，不会进入备份。 */
export function DataSettings() {
  const { t, fmtDateTime } = useI18n();
  const [data, setData] = useState<{ dir: string; backups: BackupInfo[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [armed, setArmed] = useState<{ name: string; action: "restore" | "delete" } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = () => api<{ dir: string; backups: BackupInfo[] }>("/api/backups").then(setData);
  useEffect(() => {
    void load();
  }, []);

  const kindLabel = (k: BackupInfo["kind"]) => {
    switch (k) {
      case "manual": return t("data.kind.manual");
      case "imported": return t("data.kind.imported");
      case "pre-restore": return t("data.kind.pre-restore");
      case "pre-upgrade": return t("data.kind.pre-upgrade");
    }
  };

  async function run(key: string, fn: () => Promise<string>) {
    setBusy(key);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await fn() });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
      setArmed(null);
    }
  }

  const backupNow = () =>
    run("create", async () => {
      await flushDrafts();
      const b = await api<BackupInfo>("/api/backups", { body: {} });
      return t("data.backupCreated", { convs: b.conversations ?? 0, msgs: b.messages ?? 0 });
    });

  async function importFile(f: File) {
    await run("import", async () => {
      const res = await fetch("/api/backups/import", { method: "POST", headers: { "content-type": "application/octet-stream", "x-aw-client": "1" }, body: f });
      const j = (await res.json()) as BackupInfo & { error?: string };
      if (!res.ok) throw new Error(j.error ?? t("data.importFailed"));
      return t("data.imported", { name: f.name, convs: j.conversations ?? 0 });
    });
  }

  async function restore(b: BackupInfo) {
    if (armed?.name !== b.name || armed.action !== "restore") return setArmed({ name: b.name, action: "restore" });
    setBusy(b.name);
    setMsg(null);
    try {
      await flushDrafts();
      const r = await api<{ safetyBackup: string }>(`/api/backups/${encodeURIComponent(b.name)}/restore`, { body: {} });
      setMsg({ ok: true, text: t("data.restored", { safety: r.safetyBackup }) });
      setTimeout(() => location.reload(), 900);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      setBusy(null);
      setArmed(null);
    }
  }

  const remove = (b: BackupInfo) =>
    armed?.name === b.name && armed.action === "delete"
      ? run(b.name, async () => {
          await api(`/api/backups/${encodeURIComponent(b.name)}`, { method: "DELETE" });
          return t("data.deleted", { name: b.name });
        })
      : setArmed({ name: b.name, action: "delete" });

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{t("data.title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("data.subtitle")}</p>

      <div className="mt-8 flex items-start gap-3 rounded-2xl bg-hover/60 px-4 py-3 text-[13px] text-muted">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-600" />
        <div>
          <div>{t("data.location")}<span className="select-all font-mono text-xs text-ink">{data?.dir ?? "…"}</span></div>
          <div className="mt-1">{t("data.noKeysNote")}</div>
          <div className="mt-1">{t("data.snapshotNote")}</div>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={backupNow} disabled={!!busy}>
          {busy === "create" ? <Loader2 size={15} className="animate-spin" /> : null}
          {t("data.backupNow")}
        </Button>
        <Button variant="ghost" onClick={() => fileRef.current?.click()} disabled={!!busy}>
          {busy === "import" ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          {t("data.importFile")}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".db,application/vnd.sqlite3"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void importFile(f);
          }}
        />
      </div>
      {msg && <p className={cx("mt-3 text-sm animate-fade", msg.ok ? "text-emerald-700" : "text-red-600")}>{msg.text}</p>}

      <h2 className="mt-12 text-lg font-semibold tracking-tight">{t("data.backupsHeading")}</h2>
      {data && data.backups.length === 0 && <p className="mt-3 text-sm text-faint">{t("data.noBackups")}</p>}
      <div className="-mx-3 mt-3">
        {data?.backups.map((b) => {
          const restoreArmed = armed?.name === b.name && armed.action === "restore";
          const deleteArmed = armed?.name === b.name && armed.action === "delete";
          return (
            <div key={b.name} className="group rounded-2xl px-3 py-3 hover:bg-hover/60" onMouseLeave={() => armed?.name === b.name && setArmed(null)}>
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">
                    {fmtDateTime(b.createdAt)} <span className="ml-1 text-xs font-normal text-muted">{kindLabel(b.kind)}</span>
                  </div>
                  <div className="truncate text-xs text-faint">
                    {b.valid
                      ? t("data.metaRow", {
                          convs: b.conversations ?? 0,
                          msgs: b.messages ?? 0,
                          assistants: b.assistants ?? 0,
                          size: size(b.size),
                          version: b.version ?? "?",
                        })
                      : <span className="text-red-600">{b.problem}</span>}
                  </div>
                </div>
                <a
                  href={`/api/backups/${encodeURIComponent(b.name)}/file`}
                  download
                  className="press inline-flex h-8 items-center gap-1 rounded-full bg-hover/80 px-3 text-[13px] font-medium text-ink/80 hover:bg-[#e9e9e7] hover:text-ink"
                  title={t("data.exportTip")}
                >
                  <Download size={13} /> {t("data.exportBtn")}
                </a>
                <Button variant={restoreArmed ? "primary" : "quiet"} className={restoreArmed ? "h-8 px-3" : ""} disabled={!b.valid || !!busy} onClick={() => restore(b)}>
                  {busy === b.name ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                  {restoreArmed ? t("data.confirmRestore") : t("data.restoreBtn")}
                </Button>
                <Button variant="quiet" className={cx(deleteArmed && "text-red-600")} disabled={!!busy} onClick={() => remove(b)}>
                  <Trash2 size={13} /> {deleteArmed ? t("data.confirmDeleteShort") : ""}
                </Button>
              </div>
              {restoreArmed && (
                <p className="mt-2 text-xs text-amber-700 animate-fade">
                  {t("data.restoreWarning", { convs: b.conversations ?? 0 })}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
