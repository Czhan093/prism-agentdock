"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Loader2, Sparkles, X } from "lucide-react";
import type { Conversation, Message } from "@/core/types";
import { estimateTokens } from "@/core/tokens";
import { DEFAULT_INPUT_BUDGET } from "@/core/context";
import { api, rid } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { AgentPicker } from "./NewTabDialog";
import { Avatar, Button, Field, IconButton, Input, Segmented, TextArea, cx } from "./ui";

function draftFrom(
  msgs: Message[],
  fallbackAgentName: string,
  t: (k: MessageKey, vars?: Record<string, string | number>) => string
) {
  return msgs
    .map((m) =>
      m.role === "user"
        ? `**${t("handoff.userLabel")}:**\n${m.content}`
        : m.role === "assistant"
          ? `**${m.meta.speaker?.name ?? fallbackAgentName}:**\n${m.content}`
          : `**${t("handoff.transferredLabel", { agent: m.meta.handoff?.sourceAgentName ?? "" })}:**\n${m.content}`
    )
    .join("\n\n---\n\n");
}

export function HandoffPanel({ source, onClose }: { source: Conversation; onClose: () => void }) {
  const { conversations, agents, messages, openTab, setActive, loadMessages, showToast } = useStore();
  const { t } = useI18n();
  const all = useMemo(() => (messages[source.id] ?? []).filter((m) => m.content.trim() && m.status !== "streaming"), [messages, source.id]);
  const lastAssistant = [...all].reverse().find((m) => m.role === "assistant");
  const [selected, setSelected] = useState<Set<string>>(new Set(lastAssistant ? [lastAssistant.id] : []));
  const [content, setContent] = useState("");
  const [edited, setEdited] = useState(false);
  const [task, setTask] = useState("");
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const targets = conversations.filter((c) => c.id !== source.id && c.isOpen);
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const [newAgentId, setNewAgentId] = useState(agents.find((a) => a.id !== source.agentId)?.id ?? agents[0]?.id ?? "");
  const [newTitle, setNewTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [summaryModel, setSummaryModel] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [key] = useState(rid); // 同一草稿重复提交不会重复投递

  async function aiSummarize() {
    if (!content.trim() || summarizing) return;
    setSummarizing(true);
    setErr("");
    try {
      const r = await api<{ summary: string; model: string }>("/api/handoffs/summarize", {
        body: { sourceConversationId: source.id, content, task },
      });
      setEdited(true);
      setContent(r.summary);
      setSummaryModel(r.model);
      showToast(t("handoff.aiSummarizedToast", { model: r.model }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSummarizing(false);
    }
  }

  useEffect(() => {
    if (!targets.length) setMode("new");
  }, [targets.length]);
  useEffect(() => {
    if (!edited) setContent(draftFrom(all.filter((m) => selected.has(m.id)), source.snapshot.name, t));
  }, [selected, all, edited, source.snapshot.name, t]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function deliver() {
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ targetConversationId: string; conversation: Conversation; duplicate: boolean }>("/api/handoffs", {
        body: {
          idempotencyKey: key,
          sourceConversationId: source.id,
          sourceMessageIds: [...selected],
          task,
          content,
          ...(mode === "existing" ? { targetConversationId: targetId } : { newTab: { agentId: newAgentId, title: newTitle } }),
        },
      });
      if (mode === "new") openTab(r.conversation);
      else {
        await loadMessages(r.targetConversationId);
        setActive(r.targetConversationId);
      }
      showToast(t("handoff.deliveredToast", { title: r.conversation.title }));
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const sep = t("common.listSep");
  const canSend = content.trim() && (mode === "existing" ? targetId : newAgentId);
  const targetConv = mode === "existing" ? targets.find((c) => c.id === targetId) : null;
  const newAgent = mode === "new" ? agents.find((a) => a.id === newAgentId) : null;
  const targetLabel = targetConv
    ? {
        agent: targetConv.kind === "group" ? t("handoff.groupTargetAgent", { count: targetConv.participants.length }) : targetConv.snapshot.name,
        color: targetConv.snapshot.color,
        where: t("handoff.existingConvWhere", { title: targetConv.title }),
      }
    : newAgent
      ? {
          agent: newAgent.name,
          color: newAgent.color,
          where: newTitle.trim() ? t("handoff.newConvWhereNamed", { title: newTitle.trim() }) : t("handoff.newConvWhere"),
        }
      : null;

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/10 animate-fade" onClick={onClose} />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-[520px] flex-col bg-white shadow-[-30px_0_80px_-30px_rgba(0,0,0,0.25)] animate-slide">
        <header className="flex items-center justify-between px-7 pt-6 pb-4">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">{t("handoff.title")}</h3>
            <p className="text-xs text-muted">{t("handoff.subtitle", { title: source.title })}</p>
          </div>
          <IconButton label={t("common.close")} onClick={onClose}>
            <X size={16} />
          </IconButton>
        </header>

        <div className="flex-1 space-y-8 overflow-y-auto px-7 pb-6">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-muted">{t("handoff.deliverTo")}</span>
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { value: "existing", label: t("handoff.tabExisting") },
                  { value: "new", label: t("handoff.tabNew") },
                ]}
              />
            </div>
            {mode === "existing" ? (
              <div className="-mx-2 space-y-0.5 animate-fade">
                {targets.length === 0 && <p className="px-2 text-sm text-faint">{t("handoff.noOtherTabs")}</p>}
                {targets.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setTargetId(c.id)}
                    className={cx("press flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left cursor-pointer", targetId === c.id ? "bg-hover" : "hover:bg-hover/60")}
                  >
                    <Avatar name={c.snapshot.name} color={c.snapshot.color} size={28} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.title}</span>
                      <span className="block truncate text-xs text-muted">
                        {c.kind === "group" ? t("handoff.groupSubtitle", { members: c.participants.map((p) => p.snapshot.name).join(sep) }) : c.snapshot.name}
                      </span>
                    </span>
                    <Check size={15} className={cx("mr-2 transition-all", targetId === c.id ? "opacity-100" : "opacity-0")} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-5 animate-fade">
                <Input placeholder={t("handoff.newTitlePlaceholder")} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
                <AgentPicker value={newAgentId} onChange={setNewAgentId} />
              </div>
            )}
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-muted">{t("handoff.selectMessages", { count: selected.size })}</span>
              <span className="flex gap-1">
                {lastAssistant && (
                  <Button variant="quiet" onClick={() => { setEdited(false); setSelected(new Set([lastAssistant.id])); }}>
                    {t("handoff.latestReply")}
                  </Button>
                )}
                <Button variant="quiet" onClick={() => { setEdited(false); setSelected(new Set(all.map((m) => m.id))); }}>{t("handoff.selectAll")}</Button>
                <Button variant="quiet" onClick={() => { setEdited(false); setSelected(new Set()); }}>{t("common.clear")}</Button>
              </span>
            </div>
            <div className="-mx-2 max-h-56 overflow-y-auto">
              {all.length === 0 && <p className="px-2 py-4 text-sm text-faint">{t("handoff.emptyTab")}</p>}
              {all.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => { setEdited(false); toggle(m.id); }}
                  className="press flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left hover:bg-hover/70 cursor-pointer"
                >
                  <span className={cx("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full transition-all duration-200", selected.has(m.id) ? "bg-ink text-white" : "ring-1 ring-faint")}>
                    {selected.has(m.id) && <Check size={10} strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-faint">
                      {m.role === "user" ? t("handoff.you") : m.role === "assistant" ? (m.meta.speaker?.name ?? source.snapshot.name) : t("chat.handoffBadge")}
                    </span>
                    <span className="line-clamp-2 block text-[13px] text-ink/80">{m.content}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <Field label={t("handoff.taskLabel")} hint={t("handoff.taskHint")}>
            <Input placeholder={t("handoff.taskPlaceholder")} value={task} onChange={(e) => setTask(e.target.value)} />
          </Field>

          <Field
            label={t("handoff.contentLabel")}
            hint={
              <span>
                {t("handoff.tokensEst", { count: estimateTokens(content) })}
                {summaryModel ? t("handoff.summarizedBy", { model: summaryModel }) : t("handoff.directExcerpt")}
                {edited && !summaryModel && t("handoff.manuallyEdited")}
                {estimateTokens(content) > DEFAULT_INPUT_BUDGET * 0.6 && (
                  <span className="block text-amber-600">{t("handoff.largeWarning", { budget: DEFAULT_INPUT_BUDGET })}</span>
                )}
                {edited && (
                  <button
                    className="ml-2 text-ink underline underline-offset-2 cursor-pointer"
                    onClick={() => {
                      setEdited(false);
                      setSummaryModel(null);
                    }}
                  >
                    {t("handoff.restoreExcerpt")}
                  </button>
                )}
              </span>
            }
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-faint">{t("handoff.aiHint")}</span>
              <Button variant="ghost" className="h-7 shrink-0 px-2.5 text-xs" disabled={!content.trim() || summarizing || busy} onClick={aiSummarize}>
                {summarizing ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                {summarizing ? t("handoff.summarizing") : t("handoff.aiSummarize")}
              </Button>
            </div>
            <TextArea
              className="min-h-40 max-h-80 text-[13px]"
              value={content}
              onChange={(e) => {
                setEdited(true);
                setContent(e.target.value);
              }}
            />
          </Field>
        </div>

        <footer className="px-7 py-5" style={{ borderTop: "1px solid var(--color-line)" }}>
          {err && <p className="mb-2 text-xs text-red-600">{err}</p>}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-[13px]">
              <span className="shrink-0 text-muted">{t("handoff.deliverPrefix")}</span>
              {targetLabel ? (
                <>
                  <Avatar name={targetLabel.agent} color={targetLabel.color} size={20} />
                  <span className="truncate font-medium">{targetLabel.agent}</span>
                  <span className="truncate text-muted">· {targetLabel.where}</span>
                </>
              ) : (
                <span className="text-amber-600">{t("handoff.notSelected")}</span>
              )}
            </div>
            <Button variant="primary" className="shrink-0" disabled={!canSend || busy} onClick={deliver}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              {targetLabel ? t("handoff.deliverBtn", { name: targetLabel.agent }) : t("handoff.deliverBtnFallback")} <ArrowRight size={15} />
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-faint">{t("handoff.footerNote")}</p>
        </footer>
      </aside>
    </div>
  );
}
