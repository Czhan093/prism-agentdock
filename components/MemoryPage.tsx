"use client";
import { useEffect, useState } from "react";
import { Pin, PinOff, Plus, Search, Trash2 } from "lucide-react";
import type { Conversation, Memory } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { Avatar, Button, IconButton, cx } from "./ui";

/** 记忆库：查看与管理全部记忆。模型请求时仍只使用你在对话中选中的、对该助手可见的记忆。 */
export function MemoryPage() {
  const { agents, conversations, showToast, openTab, setActive, setView, setMemoryPanel } = useStore();
  const { t, fmtDate } = useI18n();
  const [items, setItems] = useState<Memory[] | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<string>("all");
  const [text, setText] = useState("");
  const [target, setTarget] = useState<string>("workspace");
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<{ blocked: boolean; source?: Memory["source"] } | null>(null);
  // “不再记住”名单单独读取：这些条目不是记忆，只用于整理对话时比对
  const blockedView = filter === "blocked";

  const load = (query = q) => api<Memory[]>(`/api/memories?all=1${blockedView ? "&blocked=1" : ""}&q=${encodeURIComponent(query)}`).then(setItems).catch(() => setItems([]));
  useEffect(() => {
    const timer = setTimeout(() => void load(q), 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, blockedView]);

  async function add() {
    setErr("");
    try {
      await api("/api/memories", { body: { scope: target === "workspace" ? "workspace" : "agent", agentId: target === "workspace" ? undefined : target, content: text } });
      setText("");
      showToast(t("memory.addedToast"));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function remove(m: Memory, block = false) {
    setArmed(null);
    try {
      await api(`/api/memories/${m.id}${block ? "?block=1" : ""}`, { method: "DELETE" });
    } catch (e) {
      showToast((e as Error).message);
      return;
    }
    if (block || m.source?.hasSummary) setDeleted({ blocked: block, source: m.source });
    else showToast(t("memory.deletedToast"));
    await load();
  }
  async function unblock(m: Memory) {
    try {
      await api(`/api/memories/${m.id}`, { method: "DELETE" });
    } catch (e) {
      showToast((e as Error).message);
      return;
    }
    showToast(t("memory.unblockedToast"));
    await load();
  }
  async function manageSummary(conversationId: string) {
    const c = conversations.find((x) => x.id === conversationId);
    if (!c) return showToast(t("memory.convGoneToast"));
    if (c.isOpen) setActive(c.id);
    else openTab(await api<Conversation>(`/api/conversations/${c.id}`, { method: "PATCH", body: { isOpen: true } }));
    setMemoryPanel(c.id);
    setView("chat");
  }
  const agentOf = (m: Memory) => agents.find((a) => a.id === m.agentId);
  const shown = (items ?? []).filter((m) => (blockedView ? m.blocked : !m.blocked && (filter === "all" || (filter === "auto" ? m.origin === "auto" : filter === "workspace" ? m.scope === "workspace" : m.agentId === filter))));
  const chip = (on: boolean) => cx("press rounded-full px-3 py-1 text-[13px] cursor-pointer", on ? "bg-ink text-white" : "text-muted hover:bg-hover hover:text-ink");

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 pb-24 pt-8">
        <h1 className="text-2xl font-semibold tracking-tight">{t("memory.title")}</h1>
        <p className="mt-1 text-sm text-muted">{t("memory.subtitle")}</p>

        <div className="mt-8 rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_10px_30px_-14px_rgba(0,0,0,0.12)]">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("memory.addPlaceholder")}
            className="block min-h-16 w-full resize-none bg-transparent text-[15px] leading-relaxed outline-none placeholder:text-faint"
          />
          <div className="mt-3 flex items-center gap-3">
            <span className="text-xs text-muted">{t("memory.belongsTo")}</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)} className="cursor-pointer rounded-full bg-hover px-3 py-1 text-[13px] outline-none">
              <option value="workspace">{t("memory.sharedAll")}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <span className="flex-1" />
            <Button variant="ghost" disabled={!text.trim()} onClick={add}>
              <Plus size={14} /> {t("common.add")}
            </Button>
          </div>
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-1.5">
          <button className={chip(filter === "all")} onClick={() => setFilter("all")}>{t("memory.filterAll")}</button>
          <button className={chip(filter === "workspace")} onClick={() => setFilter("workspace")}>{t("memory.filterShared")}</button>
          <button className={chip(filter === "auto")} onClick={() => setFilter("auto")}>{t("memory.filterAuto")}</button>
          {agents.map((a) => (
            <button key={a.id} className={chip(filter === a.id)} onClick={() => setFilter(a.id)}>
              {a.name}
            </button>
          ))}
          <button className={chip(blockedView)} onClick={() => setFilter("blocked")} title={t("memory.filterBlockedTitle")}>
            {t("memory.filterBlocked")}
          </button>
          <span className="flex-1" />
          <span className="flex items-center gap-2 text-muted">
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("memory.searchPlaceholder")} className="w-40 bg-transparent text-sm text-ink outline-none placeholder:text-faint" />
          </span>
        </div>

        {deleted && (
          <div role="status" data-delete-notice className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl bg-hover/60 px-4 py-2.5 text-[13px] text-muted animate-fade">
            <span className="min-w-0 flex-1">
              {t("memory.deletedBanner")}
              {deleted.blocked && t("memory.blockedBanner")}
              {deleted.source?.hasSummary && t("memory.summaryStillHas", { title: deleted.source.title })}
            </span>
            {deleted.source?.hasSummary && (
              <Button variant="ghost" className="h-8" onClick={() => manageSummary(deleted.source!.conversationId)}>
                {t("memory.goManageSummary")}
              </Button>
            )}
            <Button variant="quiet" onClick={() => setDeleted(null)}>
              {t("common.gotIt")}
            </Button>
          </div>
        )}

        <div className="-mx-3 mt-4">
          {blockedView && (
            <p className="px-3 pb-2 text-xs leading-relaxed text-faint">
              {t("memory.blockedExplain")}
            </p>
          )}
          {items && shown.length === 0 && (
            <p className="px-3 py-6 text-sm text-faint">{blockedView ? t("memory.blockedEmpty") : t("memory.empty")}</p>
          )}
          {shown.map((m) => {
            const a = agentOf(m);
            if (blockedView)
              return (
                <div key={m.id} data-blocked-row className="flex items-start gap-3 rounded-2xl px-3 py-3 hover:bg-hover/60">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] leading-relaxed text-ink/70">{m.content}</div>
                    <div className="mt-1 text-xs text-faint">
                      {m.scope === "workspace" ? t("memory.appliesToAll") : t("memory.appliesToAgent", { name: a?.name ?? t("chat.deletedAssistant") })} · {t("memory.neverAutoRemember")}
                    </div>
                  </div>
                  <Button variant="quiet" onClick={() => unblock(m)}>
                    {t("memory.unblockBtn")}
                  </Button>
                </div>
              );
            return (
              <div key={m.id} className="group flex items-start gap-3 rounded-2xl px-3 py-3 hover:bg-hover/60">
                {m.scope === "workspace" ? (
                  <span className="mt-0.5 grid size-[22px] shrink-0 place-items-center rounded-full bg-sky-100 text-[10px] font-semibold text-sky-600">{t("memory.sharedBadge")}</span>
                ) : (
                  <Avatar name={a?.name ?? "?"} color={a?.color ?? "#a1a1a6"} size={22} />
                )}
                <div className="min-w-0 flex-1">
                  {editing?.id === m.id ? (
                    <textarea
                      autoFocus
                      value={editing.text}
                      onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                      onBlur={async () => {
                        if (editing.text.trim() && editing.text !== m.content) {
                          await api(`/api/memories/${m.id}`, { method: "PATCH", body: { content: editing.text } });
                          await load();
                        }
                        setEditing(null);
                      }}
                      className="block w-full resize-none bg-transparent text-[14px] leading-relaxed outline-none"
                    />
                  ) : (
                    <button className="block w-full cursor-text text-left text-[14px] leading-relaxed" onClick={() => setEditing({ id: m.id, text: m.content })}>
                      {m.content}
                    </button>
                  )}
                  <div className="mt-1 text-xs text-faint">
                    {m.scope === "workspace" ? t("memory.filterShared") : (a?.name ?? t("chat.deletedAssistant"))} · {fmtDate(m.createdAt)}
                    {m.origin === "auto" && <span className="ml-1.5 rounded-full bg-sky-50 px-1.5 py-px text-[10px] text-sky-700">{t("memory.autoTag")}</span>}
                    {m.pinned && t("memory.pinnedTag")}
                  </div>
                  {armed === m.id && (
                    <div data-delete-confirm className="mt-2 rounded-xl bg-red-50 px-3 py-2.5 text-[12px] leading-relaxed text-red-900">
                      <div className="font-medium">{t("memory.deleteTitle")}</div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        <li>{t("memory.deleteBullet1")}</li>
                        <li>{t("memory.deleteBullet2")}</li>
                        {m.source?.hasSummary && (
                          <li>{t("memory.deleteBulletSource", { title: m.source.title })}</li>
                        )}
                        <li>{t("memory.deleteBullet3")}</li>
                        <li>{t("memory.deleteBullet4")}</li>
                      </ul>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button variant="danger" className="h-8 bg-white" onClick={() => remove(m)}>
                          {t("memory.confirmDeleteBtn")}
                        </Button>
                        <Button variant="danger" className="h-8 bg-white" onClick={() => remove(m, true)}>
                          {t("memory.deleteAndBlockBtn")}
                        </Button>
                        <Button variant="ghost" className="h-8" onClick={() => setArmed(null)}>
                          {t("common.cancel")}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
                <span className="flex transition-opacity opacity-45 group-hover:opacity-100 focus-visible:opacity-100">
                  <IconButton
                    label={m.pinned ? t("memory.unpin") : t("memory.pin")}
                    onClick={async () => {
                      await api(`/api/memories/${m.id}`, { method: "PATCH", body: { pinned: !m.pinned } });
                      await load();
                    }}
                  >
                    {m.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                  </IconButton>
                  <IconButton label={t("common.delete")} className={cx("hover:text-red-600", armed === m.id && "text-red-600")} onClick={() => setArmed(armed === m.id ? null : m.id)}>
                    <Trash2 size={13} />
                  </IconButton>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
