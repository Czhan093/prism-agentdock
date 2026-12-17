"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { PanelLeft, Pencil, Plus, Search, Share2, Trash2, Users, X } from "lucide-react";
import type { Conversation } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { ChatView } from "./ChatView";
import { HandoffPanel } from "./HandoffPanel";
import { NewTabDialog } from "./NewTabDialog";
import { Avatar, Button, Dot, IconButton, cx } from "./ui";

export function Workspace() {
  const { conversations, activeId, setActive, closeTab, running, toast, openTab } = useStore();
  const { t } = useI18n();
  const [newTab, setNewTab] = useState<"direct" | "group" | null>(null);
  const [handoff, setHandoff] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const tabs = useMemo(() => conversations.filter((c) => c.isOpen).sort((a, b) => a.position - b.position), [conversations]);
  const active = tabs.find((c) => c.id === activeId) ?? null;

  useEffect(() => {
    if (!active && tabs[0]) setActive(tabs[0].id);
  }, [active, tabs, setActive]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === "t" || (e.altKey && e.key.toLowerCase() === "n")) {
        e.preventDefault();
        setNewTab("direct");
      } else if (/^[1-9]$/.test(e.key)) {
        const tab = tabs[Number(e.key) - 1];
        if (tab) {
          e.preventDefault();
          setActive(tab.id);
        }
      } else if (e.shiftKey && e.key.toLowerCase() === "h" && active) {
        e.preventDefault();
        setHandoff(true);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [tabs, active, setActive]);

  return (
    <div className="flex h-full overflow-hidden">
      <History open={sidebar} onOpen={(c) => (c.isOpen ? setActive(c.id) : reopen(c))} />

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-1 px-3">
          <IconButton label={t("workspace.history")} onClick={() => setSidebar((v) => !v)} className={cx(sidebar && "text-ink bg-hover")}>
            <PanelLeft size={16} />
          </IconButton>
          <nav data-conversation-tabs aria-label={t("workspace.tabsLabel")} className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
            {tabs.map((tab, i) => (
              <TabItem key={tab.id} t={tab} index={i} active={tab.id === activeId} busy={!!running[tab.id]} onSelect={() => setActive(tab.id)} onClose={() => closeTab(tab.id)} />
            ))}
          </nav>
          <IconButton label={t("workspace.newChatShortcut")} onClick={() => setNewTab("direct")} className="shrink-0 hover:rotate-90 transition-transform duration-300">
            <Plus size={16} />
          </IconButton>
          <div className="ml-auto flex shrink-0 items-center gap-1 pl-3">
            <Button variant="quiet" data-new-team onClick={() => setNewTab("group")}>
              <Users size={15} />{t("newTab.newGroupTitle")}
            </Button>
            {active && (
              <Button variant="ghost" onClick={() => setHandoff(true)} title={t("workspace.handoffTooltip")}>
                <Share2 size={14} /> {t("workspace.handoff")}
              </Button>
            )}
          </div>
        </header>

        <main className="relative min-h-0 flex-1">
          {active ? (
            <ChatView key={active.id} conv={active} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-center animate-rise">
              <h2 className="text-2xl font-semibold tracking-tight">{t("workspace.noOpenTitle")}</h2>
              <p className="mt-2 text-sm text-muted">{conversations.length ? t("workspace.noOpenDescHasHistory") : t("workspace.noOpenDescEmpty")}</p>
              <div className="mt-8 flex gap-2">
                <Button variant="primary" onClick={() => setNewTab("direct")}>
                  <Plus size={15} /> {t("workspace.newChat")}
                </Button>
                {conversations.length > 0 && !sidebar && (
                  <Button variant="ghost" onClick={() => setSidebar(true)}>
                    {t("workspace.openFromHistory")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      <NewTabDialog open={!!newTab} initialMode={newTab ?? "direct"} onClose={() => setNewTab(null)} />
      {handoff && active && <HandoffPanel key={active.id} source={active} onClose={() => setHandoff(false)} />}
      {toast && (
        <div className="fixed top-5 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-sm text-white shadow-lg animate-pop">{toast}</div>
      )}
    </div>
  );

  async function reopen(c: Conversation) {
    const r = await api<Conversation>(`/api/conversations/${c.id}`, { method: "PATCH", body: { isOpen: true } });
    openTab(r);
  }
}

function TabItem({ t: tab, index, active, busy, onSelect, onClose }: { t: Conversation; index: number; active: boolean; busy: boolean; onSelect: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(tab.title);
  const refresh = useStore((s) => s.refresh);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [active]);

  async function rename() {
    setEditing(false);
    if (title.trim() && title !== tab.title) {
      await api(`/api/conversations/${tab.id}`, { method: "PATCH", body: { title } });
      await refresh();
    } else setTitle(tab.title);
  }

  const sep = t("common.listSep");
  const roleLabel = tab.kind === "group"
    ? t("workspace.groupMembersTooltip", { members: tab.participants.map((p) => p.snapshot.name).join(sep) })
    : tab.snapshot.name;

  return (
    <button
      ref={ref}
      onClick={onSelect}
      onDoubleClick={() => setEditing(true)}
      onAuxClick={(e) => e.button === 1 && onClose()}
      title={`${tab.title} · ${roleLabel}${index < 9 ? ` (Ctrl+${index + 1})` : ""} · ${t("workspace.doubleClickRename")}`}
      className={cx(
        "press group relative flex h-9 max-w-52 shrink-0 items-center gap-2 rounded-full pl-3 pr-1.5 text-[13px] cursor-pointer",
        active ? "bg-white text-ink shadow-[0_1px_3px_rgba(0,0,0,0.08)]" : "text-muted hover:text-ink hover:bg-hover"
      )}
    >
      <span className="relative grid place-items-center">
        {tab.kind === "group" ? (
          <span className="flex items-center -space-x-1">
            {tab.participants.slice(0, 3).map((p) => (
              <span key={p.agentId} className="size-2 rounded-full ring-1 ring-white" style={{ background: p.snapshot.color }} />
            ))}
          </span>
        ) : (
          <Dot color={tab.snapshot.color} />
        )}
        {busy && <span className="absolute size-2 animate-ping rounded-full" style={{ background: tab.snapshot.color }} />}
      </span>
      {editing ? (
        <input
          autoFocus
          value={title}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === "Enter") void rename();
            if (e.key === "Escape") {
              setTitle(tab.title);
              setEditing(false);
            }
          }}
          className="w-28 bg-transparent outline-none"
        />
      ) : (
        <span className="truncate font-medium">{tab.title}</span>
      )}
      <span
        role="button"
        aria-label={t("workspace.closeTab")}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className={cx("grid size-5 place-items-center rounded-full hover:bg-black/5 transition-opacity", active ? "opacity-60 hover:opacity-100" : "opacity-30 group-hover:opacity-70")}
      >
        <X size={12} />
      </span>
    </button>
  );
}

function History({ open, onOpen }: { open: boolean; onOpen: (c: Conversation) => void }) {
  const { conversations, activeId, refresh, setActive } = useStore();
  const { t, fmtDate } = useI18n();
  const [armed, setArmed] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const term = q.trim().toLowerCase();
  const sorted = [...conversations]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter(
      (c) =>
        !term ||
        c.title.toLowerCase().includes(term) ||
        c.snapshot.name.toLowerCase().includes(term) ||
        c.participants.some((p) => p.snapshot.name.toLowerCase().includes(term))
    );
  async function rename() {
    if (!renaming) return;
    const title = renaming.title.trim();
    setRenaming(null);
    if (!title) return;
    await api(`/api/conversations/${renaming.id}`, { method: "PATCH", body: { title } });
    await refresh();
  }
  return (
    <aside
      className={cx(
        "shrink-0 overflow-hidden transition-[width,opacity] duration-400 ease-[cubic-bezier(0.22,1,0.36,1)]",
        open ? "w-64 opacity-100" : "w-0 opacity-0"
      )}
    >
      <div className="flex h-full w-64 flex-col px-3 pb-4">
        <div className="px-2 pt-5 pb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-faint">{t("workspace.history")}</div>
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-hover/70 px-2.5 py-1.5 text-muted">
          <Search size={13} className="shrink-0" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("workspace.searchPlaceholder")} aria-label={t("workspace.searchAria")} className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-faint" />
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto">
          {sorted.length === 0 && <p className="px-2 py-3 text-xs text-faint">{term ? t("workspace.noMatches") : t("workspace.noChatsYet")}</p>}
          {sorted.map((c) => (
            <div
              key={c.id}
              className={cx("group flex items-center gap-2.5 rounded-xl px-2 py-2 cursor-pointer", c.id === activeId ? "bg-hover" : "hover:bg-hover/60")}
              onClick={() => onOpen(c)}
            >
              {c.kind === "group" ? (
                <span className="grid size-[22px] shrink-0 place-items-center rounded-full bg-hover text-ink">
                  <Users size={12} />
                </span>
              ) : (
                <Avatar name={c.snapshot.name} color={c.snapshot.color} size={22} />
              )}
              <div className="min-w-0 flex-1">
                {renaming?.id === c.id ? (
                  <input
                    autoFocus
                    aria-label={t("workspace.chatNameAria")}
                    value={renaming.title}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenaming({ id: c.id, title: e.target.value })}
                    onBlur={rename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void rename();
                      if (e.key === "Escape") setRenaming(null);
                    }}
                    className="w-full rounded-md bg-white px-1.5 py-0.5 text-[13px] outline-none ring-1 ring-ink/30"
                  />
                ) : (
                  <div className={cx("truncate text-[13px]", c.isOpen ? "text-ink" : "text-muted")}>{c.title}</div>
                )}
                <div className="truncate text-[11px] text-faint">
                  {c.kind === "group" ? t("workspace.groupCount", { count: c.participants.length }) : c.snapshot.name} · {fmtDate(c.updatedAt)}
                  {!c.isOpen && t("workspace.closedClickReopen")}
                </div>
              </div>
              <button
                title={t("common.rename")}
                aria-label={t("common.rename")}
                className="cursor-pointer text-faint transition-opacity hover:text-ink opacity-45 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenaming({ id: c.id, title: c.title });
                }}
              >
                <Pencil size={13} />
              </button>
              <button
                title={armed === c.id ? t("workspace.confirmDeleteTip") : t("workspace.deleteForeverTip")}
                className={cx("cursor-pointer text-[11px] transition-opacity", armed === c.id ? "text-red-600 opacity-100" : "text-faint hover:text-red-600 opacity-45 group-hover:opacity-100 focus-visible:opacity-100")}
                onMouseLeave={() => armed === c.id && setArmed(null)}
                onClick={async (e) => {
                  e.stopPropagation();
                  if (armed !== c.id) return setArmed(c.id);
                  setArmed(null);
                  await api(`/api/conversations/${c.id}`, { method: "DELETE" });
                  if (c.id === activeId) setActive(null);
                  await refresh();
                }}
              >
                {armed === c.id ? t("workspace.deleteConfirmShort") : <Trash2 size={13} />}
              </button>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
