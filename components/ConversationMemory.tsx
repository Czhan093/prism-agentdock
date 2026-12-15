"use client";
import { useCallback, useEffect, useState } from "react";
import { History, Loader2, X } from "lucide-react";
import type { Conversation } from "@/core/types";
import { memoryOn, type ConversationMemoryState } from "@/core/memory-chain";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { Button, IconButton, cx } from "./ui";

export const SUMMARY_MAX = 2000;

/**
 * 读取这个对话的摘要现状。摘要在回答完成后的后台整理中生成（需要调用一次模型，可能比回答晚几秒到几十秒），
 * 所以回答结束后读取一次，只要后台还在整理就继续读，直到整理结束。
 */
export function useConversationMemory(conv: Conversation, count: number, busy: boolean) {
  const [state, setState] = useState<ConversationMemoryState | null>(null);
  const isGroup = conv.kind === "group";
  const enabled = !isGroup && memoryOn(conv.snapshot);
  const reload = useCallback(
    () =>
      isGroup
        ? Promise.resolve(null)
        : api<ConversationMemoryState>(`/api/conversations/${conv.id}/memory`)
            .then((s) => (setState(s), s))
            .catch(() => null),
    [conv.id, isGroup]
  );
  useEffect(() => {
    if (!isGroup) void reload();
  }, [reload, conv.agentRevision, isGroup]);
  useEffect(() => {
    if (isGroup || busy || !enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async (n: number) => {
      const s = await reload();
      if (alive && s?.organizing && n < 90) timer = setTimeout(() => void tick(n + 1), 2000);
    };
    timer = setTimeout(() => void tick(0), 1200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [reload, count, busy, enabled]);
  return { state, setState, reload };
}

/** 对话顶部：这个对话当前是否启用长期记忆，以及已有摘要现在是否会被使用（原文始终完整保存在下方） */
export function MemoryChainNote({ conv, state, onManage }: { conv: Conversation; state: ConversationMemoryState | null; onManage: () => void }) {
  const { t } = useI18n();
  const latest = state?.episodes[state.episodes.length - 1];
  if (!state || (!latest && !state.clearedTo)) return null;
  const enabled = memoryOn(conv.snapshot);
  const text = latest
    ? enabled
      ? t("convMem.noteOn", { to: latest.seqTo })
      : t("convMem.noteOff", { to: latest.seqTo })
    : t("convMem.noteCleared", { to: state.clearedTo ?? 0 });
  return (
    <div data-memory-note className="mb-6 flex items-center gap-3 rounded-2xl bg-hover/50 px-4 py-2.5 text-[13px] text-muted animate-fade">
      <span className="min-w-0 flex-1">{text}</span>
      <button onClick={onManage} className="press shrink-0 rounded-full bg-white px-3 py-1 font-medium text-ink ring-1 ring-black/15 hover:ring-black/30 cursor-pointer">
        {t("convMem.viewAndManage")}
      </button>
    </div>
  );
}

/**
 * “此对话的长期记忆”面板：说明当前状态，查看、修改、清除这个对话的摘要，或从原文重新整理。
 * 所有操作只影响摘要；聊天原文和记忆库条目不受影响。
 */
export function ConversationMemoryPanel({ conv, state, onChange, onClose }: { conv: Conversation; state: ConversationMemoryState | null; onChange: (s: ConversationMemoryState) => void; onClose: () => void }) {
  const { agents, setView, showToast } = useStore();
  const { t, fmtDateTime } = useI18n();
  const enabled = memoryOn(conv.snapshot);
  const agent = agents.find((a) => a.id === conv.agentId);
  const agentEnabled = agent ? memoryOn(agent) : enabled;
  const latest = state?.episodes[state.episodes.length - 1];
  const rebuild = state?.rebuild ?? null;
  const [mode, setMode] = useState<"view" | "edit" | "clear" | "rebuild">("view");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const url = `/api/conversations/${conv.id}/memory`;

  async function run(fn: () => Promise<ConversationMemoryState>, done: string) {
    setBusy(true);
    setErr("");
    try {
      onChange(await fn());
      setMode("view");
      showToast(done);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const save = () => run(() => api<ConversationMemoryState>(url, { method: "PATCH", body: { summary: text } }), t("convMem.savedToast"));
  const clear = () => run(() => api<ConversationMemoryState>(url, { method: "DELETE" }), t("convMem.clearedToast"));
  const rebuildNow = () => run(() => api<ConversationMemoryState>(url, { method: "POST", body: {} }), t("convMem.rebuiltToast"));
  const open = (m: typeof mode) => {
    setErr("");
    setMode(m);
  };
  // 从原文重新整理：有整理过的范围（现有摘要或清除后的空缺）并且长期记忆开启时可用
  const rebuildButton = rebuild && enabled && (
    <Button variant="quiet" disabled={state?.organizing} onClick={() => open("rebuild")}>
      {t("convMem.rebuildBtn")}
    </Button>
  );

  return (
    <div role="dialog" aria-label={t("convMem.panelTitle")} data-memory-panel className="absolute bottom-full left-6 right-6 mb-3 max-h-[70vh] overflow-y-auto rounded-3xl bg-white p-5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.25)] animate-pop">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">{t("convMem.panelTitle")}</h3>
        <span data-memory-state className={cx("rounded-full px-2 py-0.5 text-[11px] font-medium", enabled ? "bg-emerald-50 text-emerald-700" : "bg-hover text-muted")}>
          {enabled ? t("common.enabled") : t("common.disabled")}
        </span>
        <span className="flex-1" />
        <IconButton label={t("common.close")} onClick={onClose}>
          <X size={14} />
        </IconButton>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-muted">
        {enabled ? t("convMem.descOn") : t("convMem.descOff")}
      </p>
      {agent && agentEnabled !== enabled && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-900">
          {t("convMem.mismatch", { name: agent.name, state: agentEnabled ? t("common.enabled") : t("common.disabled") })}
        </p>
      )}
      <p className="mt-2 text-xs leading-relaxed text-faint">{t("convMem.toggleLocationHint")}</p>

      <div className="mt-4 pt-4" style={{ borderTop: "1px solid var(--color-line)" }}>
        <div className="flex items-center gap-2 text-[13px] font-medium">
          {t("convMem.summaryHeading")}
          {latest && <span className="font-normal text-faint">{t("convMem.summaryRange", { to: latest.seqTo, time: fmtDateTime(latest.createdAt) })}</span>}
          {(state?.organizing || (busy && mode === "rebuild")) && (
            <span data-memory-organizing className="inline-flex items-center gap-1 font-normal text-faint">
              <Loader2 size={12} className="animate-spin" /> {busy && mode === "rebuild" ? t("convMem.rebuildingNow") : t("convMem.organizingNow")}
            </span>
          )}
        </div>

        {!state && <p className="mt-2 text-[13px] text-faint">{t("convMem.reading")}</p>}
        {state && !latest && (
          <>
            <p data-memory-empty className="mt-2 text-[13px] leading-relaxed text-muted">
              {state.clearedTo
                ? t("convMem.emptyCleared", { to: state.clearedTo, extra: enabled ? t("convMem.emptyClearedExtra") : "" })
                : enabled
                  ? t("convMem.emptyOn")
                  : t("convMem.emptyOff")}
            </p>
            {mode === "view" && rebuildButton && <div className="mt-3">{rebuildButton}</div>}
          </>
        )}

        {latest && mode !== "edit" && (
          <p data-memory-summary className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl bg-hover/50 px-3 py-2 text-[13px] leading-relaxed text-ink/80">
            {latest.summary}
          </p>
        )}
        {latest && mode === "view" && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="quiet"
              onClick={() => {
                setText(latest.summary);
                open("edit");
              }}
            >
              {t("convMem.editSummary")}
            </Button>
            {rebuildButton}
            <Button variant="quiet" className="hover:text-red-600" onClick={() => open("clear")}>
              {t("convMem.clearSummary")}
            </Button>
            <span className="text-xs text-faint">{enabled ? t("convMem.usingSummary") : t("convMem.notUsingSummary")}</span>
          </div>
        )}

        {latest && mode === "edit" && (
          <div className="mt-2">
            <textarea
              autoFocus
              aria-label={t("convMem.summaryAria")}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="block min-h-28 w-full resize-y rounded-xl bg-hover/50 px-3 py-2 text-[13px] leading-relaxed outline-none ring-1 ring-black/10 focus:ring-ink/40"
            />
            <p className="mt-2 text-xs leading-relaxed text-faint">
              {t("convMem.editHint")}
              <span className={cx("ml-1", text.length > SUMMARY_MAX && "text-red-600")}>
                {text.length} / {SUMMARY_MAX}
              </span>
            </p>
            <div className="mt-2 flex items-center gap-2">
              <Button variant="primary" className="h-9 px-4" disabled={busy || !text.trim() || text.length > SUMMARY_MAX || text.trim() === latest.summary} onClick={save}>
                {t("convMem.saveChanges")}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setMode("view")}>
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        )}

        {latest && mode === "clear" && (
          <div data-memory-clear-confirm className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-[12px] leading-relaxed text-red-900">
            <div className="font-medium">{t("convMem.clearTitle")}</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li>{t("convMem.clearBullet1")}</li>
              <li>{t("convMem.clearBullet2")}</li>
              <li>{t("convMem.clearBullet3", { to: latest.seqTo, extra: enabled ? t("convMem.clearBullet3Extra") : "" })}</li>
              <li>{t("convMem.clearBullet4")}</li>
              <li>{t("convMem.clearBullet5")}</li>
            </ul>
            <div className="mt-2 flex items-center gap-2">
              <Button variant="danger" className="h-8 bg-white" disabled={busy} onClick={clear}>
                {t("convMem.confirmClear")}
              </Button>
              <Button variant="ghost" className="h-8" disabled={busy} onClick={() => setMode("view")}>
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        )}

        {rebuild && mode === "rebuild" && (
          <div data-memory-rebuild-confirm className="mt-3 rounded-xl bg-hover/70 px-3 py-2.5 text-[12px] leading-relaxed text-ink/80">
            <div className="font-medium">{t("convMem.rebuildTitle", { to: rebuild.seqTo })}</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li>{t("convMem.rebuildBullet1", { calls: rebuild.calls, tokens: rebuild.tokens.toLocaleString(), model: conv.snapshot.model })}</li>
              <li>{t("convMem.rebuildBullet2")}</li>
              <li>{t("convMem.rebuildBullet3")}</li>
              <li>{t("convMem.rebuildBullet4")}</li>
              <li>{t("convMem.rebuildBullet5")}</li>
            </ul>
            <div className="mt-2 flex items-center gap-2">
              <Button variant="primary" className="h-8 px-4" disabled={busy} onClick={rebuildNow}>
                {busy && <Loader2 size={13} className="animate-spin" />}
                {t("convMem.startRebuild")}
              </Button>
              <Button variant="ghost" className="h-8" disabled={busy} onClick={() => setMode("view")}>
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        )}
        {err && <p role="alert" className="mt-2 text-sm text-red-600">{err}</p>}
      </div>

      <div className="mt-4 flex items-center gap-2 pt-3 text-xs text-faint" style={{ borderTop: "1px solid var(--color-line)" }}>
        <span className="flex-1">{t("convMem.footerSeparate")}</span>
        <Button
          variant="quiet"
          onClick={() => {
            onClose();
            setView("memory");
          }}
        >
          {t("convMem.openLibrary")}
        </Button>
      </div>
    </div>
  );
}

/** 输入框下方的状态按钮：随时能看到这个对话的长期记忆是开是关，点击打开管理面板 */
export function MemoryStatusButton({ conv, open, onToggle }: { conv: Conversation; open: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  const enabled = memoryOn(conv.snapshot);
  return (
    <Button
      variant="quiet"
      data-memory-status
      aria-expanded={open}
      title={enabled ? t("convMem.statusTitleOn") : t("convMem.statusTitleOff")}
      onClick={onToggle}
      className={cx(open && "text-ink bg-hover", !enabled && "text-muted")}
    >
      <History size={14} /> {t("convMem.statusBtn", { state: enabled ? t("common.enabled") : t("common.disabled") })}
    </Button>
  );
}
