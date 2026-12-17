"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, Brain, Check, Copy, EyeOff, Eye, Loader2, Play, Plus, RefreshCw, Square, Target, Users, Wrench, X } from "lucide-react";
import type { Conversation, Memory, Message } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { ContextInspector, RequestDetails } from "./ContextInspector";
import { PlanSummary, TeamPlanControls } from "./TeamPlan";
import type { PlanRequest } from "@/core/types";
import { Markdown } from "./Markdown";
import { KeyInput, needsKey } from "./KeyPrompt";
import { parseMentions, requiredInputTokens } from "@/core/context";
import { memoryOn } from "@/core/memory-chain";
import { ConversationMemoryPanel, MemoryChainNote, MemoryStatusButton, useConversationMemory } from "./ConversationMemory";
import { Avatar, Button, IconButton, Input, TextArea, cx } from "./ui";

export function ChatView({ conv }: { conv: Conversation }) {
  const { messages, loadMessages, running, relayProgress, errors, send, runGroupTurn, stop, agents, refresh, showToast } = useStore();
  const { t } = useI18n();
  const list = messages[conv.id];
  const busy = !!running[conv.id];
  const progress = relayProgress[conv.id];
  const isGroup = conv.kind === "group";
  const agent = agents.find((a) => a.id === conv.agentId);
  const outdated = !isGroup && agent && agent.revision > conv.agentRevision;
  const outdatedGroupCount = isGroup
    ? conv.participants.filter((p) => {
        const latest = agents.find((a) => a.id === p.agentId);
        return latest && latest.revision > p.agentRevision;
      }).length
    : 0;
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const memory = useConversationMemory(conv, list?.length ?? 0, busy);
  const setMemoryPanel = useStore((s) => s.setMemoryPanel);
  const summarizedTo = memory.state?.episodes.at(-1)?.seqTo ?? 0;

  useEffect(() => {
    if (!list) void loadMessages(conv.id);
  }, [conv.id, list, loadMessages]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [list]);

  async function applyLatest() {
    let next: Conversation;
    try {
      next = await api<Conversation>(`/api/conversations/${conv.id}`, { method: "PATCH", body: { applyLatestAgent: true } });
    } catch (e) {
      showToast((e as Error).message);
      return;
    }
    await refresh();
    if (isGroup) {
      showToast(t("chat.groupSynced"));
      return;
    }
    const was = memoryOn(conv.snapshot);
    const now = memoryOn(next.snapshot);
    showToast(was === now ? t("chat.appliedLatest") : now ? t("chat.appliedMemoryOn") : t("chat.appliedMemoryOff"));
  }

  return (
    <div className="flex h-full flex-col">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 overflow-y-auto"
      >
        <div className={cx("mx-auto w-full max-w-[760px] px-6 pt-8", isGroup ? "pb-56" : "pb-40")}>
          {isGroup ? (
            <GroupHeader conv={conv} busy={busy} progress={progress} outdatedCount={outdatedGroupCount} onSync={applyLatest} />
          ) : (
            <MemoryChainNote conv={conv} state={memory.state} onManage={() => setMemoryPanel(conv.id)} />
          )}
          {outdated && (
            <div className="mb-6 flex items-center gap-3 text-[13px] text-muted animate-fade">
              <RefreshCw size={13} />
              <span>
                {t("chat.outdatedNotice", { name: conv.snapshot.name })}
                <span className="ml-1 text-faint">(v{conv.agentRevision} → v{agent!.revision})</span>
              </span>
              <button onClick={applyLatest} className="press shrink-0 rounded-full bg-white px-3 py-1 font-medium text-ink ring-1 ring-black/15 hover:ring-black/30 cursor-pointer">
                {t("chat.applyLatestBtn")}
              </button>
            </div>
          )}
          {list && list.length === 0 && (conv.teamPlan ? (
            <div className="mb-10">
              <h2 className="mb-2 text-xl font-semibold">{t("plan.title")}</h2>
              <PlanSummary conv={conv} complete={0} />
              <p className="mt-3 text-xs leading-relaxed text-muted">{t("plan.notice")}</p>
            </div>
          ) : <Empty conv={conv} />)}
          <div className="space-y-8">
            {list?.map((m) => (
              <MessageItem key={m.id} m={m} conv={conv} followed={list.some((x) => x.role === "user" && x.sequence > m.sequence)} summarizedTo={summarizedTo} onContextChange={() => void memory.reload()} />
            ))}
          </div>
          {errors[conv.id] && <p className="mt-6 text-sm text-red-600 animate-fade">{errors[conv.id]}</p>}
        </div>
      </div>
      <Composer
        key={conv.id}
        conv={conv}
        busy={busy}
        progress={progress}
        memory={memory}
        onSend={(text, mem, speakerAgentIds) => {
          stick.current = true;
          void send(conv.id, text, mem, speakerAgentIds !== undefined ? { speakerAgentIds } : undefined);
        }}
        onGroupTurn={(opts) => {
          stick.current = true;
          void runGroupTurn(conv.id, opts);
        }}
        onStop={() => stop(conv.id)}
      />
    </div>
  );
}

function GroupHeader({
  conv,
  busy,
  progress,
  outdatedCount,
  onSync,
}: {
  conv: Conversation;
  busy: boolean;
  progress?: { step: number; total: number; speakerName: string; speakerColor: string };
  outdatedCount: number;
  onSync: () => void;
}) {
  const { agents, refresh, showToast } = useStore();
  const { t } = useI18n();
  const [panel, setPanel] = useState<"none" | "goal" | "members" | "template">("none");
  const [goal, setGoal] = useState(conv.groupGoal ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(() => conv.participants.map((p) => p.agentId));
  const [tplName, setTplName] = useState(conv.title);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setGoal(conv.groupGoal ?? "");
    setMemberIds(conv.participants.map((p) => p.agentId));
    setTplName(conv.title);
  }, [conv.groupGoal, conv.participants, conv.title, conv.id]);

  function togglePanel(target: "goal" | "members" | "template") {
    setPanel((cur) => (cur === target ? "none" : target));
    if (target === "members") setMemberIds(conv.participants.map((p) => p.agentId));
    if (target === "template") setTplName(conv.title);
  }

  function moveMember(id: string, dir: -1 | 1) {
    setMemberIds((prev) => {
      const i = prev.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  async function saveGoal() {
    setSaving(true);
    try {
      await api(`/api/conversations/${conv.id}`, { method: "PATCH", body: { groupGoal: goal } });
      await refresh();
      setPanel("none");
      showToast(t("chat.goalSaved"));
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function saveMembers() {
    if (memberIds.length < 2) return;
    setSaving(true);
    try {
      await api(`/api/conversations/${conv.id}`, { method: "PATCH", body: { participantAgentIds: memberIds } });
      await refresh();
      setPanel("none");
      showToast(t("chat.membersSaved"));
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function saveAsTemplate() {
    if (!tplName.trim()) return;
    setSaving(true);
    try {
      await api("/api/group-templates", {
        body: { name: tplName.trim(), goal: conv.groupGoal, agentIds: conv.participants.map((p) => p.agentId), steps: conv.teamPlan?.steps },
      });
      await refresh();
      setPanel("none");
      showToast(t("chat.templateSaved", { name: tplName.trim() }));
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const addableAgents = agents.filter((a) => !memberIds.includes(a.id));

  return (
    <div className="mb-6 rounded-2xl bg-white/85 px-4 py-3 ring-1 ring-black/6 animate-fade">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted">{conv.teamPlan ? conv.title : t("chat.collabOrder")}</span>
        {conv.participants.map((p, idx) => {
          const speaking = busy && progress?.speakerName === p.snapshot.name;
          return (
            <span
              key={p.agentId}
              className={cx(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs transition-all",
                speaking ? "bg-ink text-white shadow-sm" : "bg-hover/80 text-ink"
              )}
            >
              {!conv.teamPlan && <span className="text-[10px] opacity-60">{idx + 1}</span>}
              <span className="size-1.5 rounded-full" style={{ background: speaking ? "#fff" : p.snapshot.color }} />
              <span className="font-medium">{p.snapshot.name}</span>
              {p.snapshot.tools?.enabled && p.snapshot.tools.allowedIds.length > 0 && (
                <Wrench size={10} className="opacity-65" />
              )}
            </span>
          );
        })}
        <span className="ml-auto flex flex-wrap items-center gap-1">
          {outdatedCount > 0 && (
            <button
              type="button"
              onClick={onSync}
              className="press inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200 hover:ring-amber-400 cursor-pointer"
            >
              <RefreshCw size={11} /> {t("chat.syncLatestCount", { count: outdatedCount })}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => togglePanel("members")}
            className={cx("press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs cursor-pointer disabled:opacity-40", panel === "members" ? "bg-hover text-ink font-medium" : "text-muted hover:bg-hover hover:text-ink")}
          >
            <Users size={12} /> {t("chat.manageMembers")}
          </button>
          <button
            type="button"
            onClick={() => togglePanel("goal")}
            hidden={!!conv.teamPlan}
            className={cx("press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs cursor-pointer", panel === "goal" ? "bg-hover text-ink font-medium" : "text-muted hover:bg-hover hover:text-ink")}
          >
            <Target size={12} /> {conv.groupGoal ? t("chat.goal") : t("chat.setGoal")}
          </button>
          <button
            type="button"
            onClick={() => togglePanel("template")}
            className={cx("press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs cursor-pointer", panel === "template" ? "bg-hover text-ink font-medium" : "text-muted hover:bg-hover hover:text-ink")}
          >
            <Bookmark size={12} /> {t("chat.saveAsTemplate")}
          </button>
        </span>
      </div>

      {panel === "none" && conv.groupGoal && <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{conv.groupGoal}</p>}

      {panel === "goal" && (
        <div className="mt-3 space-y-2 border-t border-line pt-3 animate-fade">
          <TextArea
            className="min-h-20 text-xs"
            placeholder={t("chat.goalPlaceholder")}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <div className="flex justify-end gap-1.5">
            <Button variant="quiet" onClick={() => { setGoal(conv.groupGoal ?? ""); setPanel("none"); }}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" className="h-8 px-3 text-xs" disabled={saving} onClick={saveGoal}>
              {t("chat.saveGoal")}
            </Button>
          </div>
        </div>
      )}

      {panel === "members" && (
        <div className="mt-3 space-y-3 border-t border-line pt-3 animate-fade">
          <div className="text-xs text-muted">{t("chat.membersHint")}</div>
          <div className="space-y-1">
            {memberIds.map((id, idx) => {
              const part = conv.participants.find((p) => p.agentId === id);
              const ag = agents.find((a) => a.id === id);
              const name = part?.snapshot.name ?? ag?.name ?? t("chat.deletedAssistant");
              const color = part?.snapshot.color ?? ag?.color ?? "#6366f1";
              return (
                <div key={id} className="flex items-center gap-2 rounded-xl bg-hover/60 px-2.5 py-1.5 text-xs">
                  <span className="grid size-4 place-items-center rounded-full bg-ink text-[10px] font-semibold text-white">{idx + 1}</span>
                  <Avatar name={name} color={color} size={20} />
                  <span className="flex-1 truncate font-medium">{name}</span>
                  <button type="button" disabled={idx === 0} onClick={() => moveMember(id, -1)} aria-label={t("chat.moveUpShort")} className="rounded p-1 text-muted hover:bg-white hover:text-ink disabled:opacity-25 cursor-pointer">
                    <ArrowUp size={12} />
                  </button>
                  <button type="button" disabled={idx === memberIds.length - 1} onClick={() => moveMember(id, 1)} aria-label={t("chat.moveDownShort")} className="rounded p-1 text-muted hover:bg-white hover:text-ink disabled:opacity-25 cursor-pointer">
                    <ArrowDown size={12} />
                  </button>
                  <button
                    type="button"
                    disabled={memberIds.length <= 2}
                    onClick={() => setMemberIds((prev) => prev.filter((x) => x !== id))}
                    className="rounded px-2 py-0.5 text-[11px] text-muted hover:bg-white hover:text-red-600 disabled:opacity-25 cursor-pointer"
                  >
                    {t("chat.removeMember")}
                  </button>
                </div>
              );
            })}
          </div>
          {addableAgents.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] text-faint">{t("chat.addOtherAssistants")}</div>
              <div className="flex flex-wrap gap-1.5">
                {addableAgents.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setMemberIds((prev) => [...prev, a.id])}
                    className="press inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs ring-1 ring-black/10 hover:ring-ink/30 cursor-pointer"
                  >
                    <Plus size={11} />
                    <span className="size-1.5 rounded-full" style={{ background: a.color }} />
                    {a.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-1.5">
            <Button variant="quiet" onClick={() => setPanel("none")}>{t("common.cancel")}</Button>
            <Button variant="primary" className="h-8 px-3 text-xs" disabled={saving || memberIds.length < 2} onClick={saveMembers}>
              {t("chat.saveMembers")}
            </Button>
          </div>
        </div>
      )}

      {panel === "template" && (
        <div className="mt-3 space-y-2 border-t border-line pt-3 animate-fade">
          <div className="text-xs text-muted">{t("chat.templateHint")}</div>
          <div className="flex items-center gap-2">
            <Input value={tplName} onChange={(e) => setTplName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void saveAsTemplate()} placeholder={t("chat.templatePlaceholder")} />
            <Button variant="quiet" onClick={() => setPanel("none")}>{t("common.cancel")}</Button>
            <Button variant="primary" className="h-8 shrink-0 px-3 text-xs" disabled={saving || !tplName.trim()} onClick={saveAsTemplate}>
              {t("chat.saveTemplate")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Empty({ conv }: { conv: Conversation }) {
  const setDraft = useStore((s) => s.setDraft);
  const { t, starters: directStarters, groupStarters } = useI18n();
  const isGroup = conv.kind === "group";
  const starters = isGroup ? groupStarters : directStarters;
  return (
    <div className="flex flex-col items-center pt-[10vh] text-center animate-rise">
      {isGroup ? (
        <div className="flex items-center -space-x-2">
          {conv.participants.map((p) => (
            <span key={p.agentId} className="rounded-full ring-2 ring-canvas">
              <Avatar name={p.snapshot.name} color={p.snapshot.color} size={46} />
            </span>
          ))}
        </div>
      ) : (
        <Avatar name={conv.snapshot.name} color={conv.snapshot.color} size={56} />
      )}
      <h2 className="mt-5 text-2xl font-semibold tracking-tight">{isGroup ? conv.title : conv.snapshot.name}</h2>
      <p className="mt-1 max-w-md text-sm text-muted">
        {isGroup
          ? conv.groupGoal || t("chat.groupEmptyFallback", { count: conv.participants.length })
          : (conv.snapshot.persona || conv.snapshot.role || "").split("\n")[0] || t("chat.directEmptyFallback")}
      </p>
      <div className="mt-8 flex max-w-xl flex-wrap justify-center gap-2">
        {starters.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => {
              setDraft(conv.id, { text: prompt });
              requestAnimationFrame(() => {
                const ta = document.querySelector<HTMLTextAreaElement>("main textarea[data-composer]");
                ta?.focus();
                ta?.setSelectionRange(prompt.length, prompt.length);
              });
            }}
            data-starter
            className="press rounded-full bg-white px-3.5 py-1.5 text-[13px] text-ink/80 ring-1 ring-black/10 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:text-ink hover:ring-black/25 cursor-pointer"
          >
            {prompt}
          </button>
        ))}
      </div>
      <p className="mt-6 text-xs text-faint">
        {isGroup
          ? t("chat.groupEmptyHint")
          : t("chat.directEmptyHint", { model: conv.snapshot.model })}
      </p>
    </div>
  );
}

function MessageItem({ m, conv, followed, summarizedTo, onContextChange }: { m: Message; conv: Conversation; followed: boolean; summarizedTo: number; onContextChange: () => void }) {
  const { loadMessages, showToast } = useStore();
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const excluded = !!m.meta.excluded;
  async function toggleExcluded() {
    try {
      await api(`/api/messages/${m.id}`, { method: "PATCH", body: { excluded: !excluded } });
    } catch (e) {
      showToast((e as Error).message);
      return;
    }
    await loadMessages(conv.id);
    onContextChange();
    showToast(excluded ? t("chat.contextRestored") : t("chat.contextExcluded"));
  }
  const contextToggle = (
    <IconButton label={excluded ? t("chat.includeInContext") : t("chat.excludeFromContext")} className="size-7" onClick={toggleExcluded}>
      {excluded ? <Eye size={13} /> : <EyeOff size={13} />}
    </IconButton>
  );
  const excludedNote = excluded && (
    <p data-excluded-note className="mt-1 text-xs text-faint">
      {t("chat.excludedNote")}
      {m.sequence <= summarizedTo && t("chat.excludedInSummaryNote")}
    </p>
  );

  if (m.role === "user")
    return (
      <div className="group flex flex-col items-end animate-rise">
        <div className="flex max-w-[85%] items-end gap-1">
          <span className="shrink-0 transition-opacity opacity-45 group-hover:opacity-100 focus-within:opacity-100">{contextToggle}</span>
          <div className={cx("whitespace-pre-wrap rounded-3xl bg-hover px-5 py-3 text-[15px] leading-relaxed transition-opacity", excluded && "opacity-45")}>{m.content}</div>
        </div>
        {excludedNote}
      </div>
    );

  if (m.role === "handoff") {
    const h = m.meta.handoff!;
    return (
      <div className={cx("group relative pl-5 animate-rise transition-opacity", h.excluded && "opacity-45")}>
        <span className="absolute left-0 top-1 bottom-1 w-[3px] rounded-full bg-gradient-to-b from-accent to-sky-400" />
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <span className="font-medium text-ink">{t("chat.handoffBadge")}</span>
          <span>{t("chat.handoffFrom", { title: h.sourceTitle, agent: h.sourceAgentName })}</span>
          <button
            className="press ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 opacity-45 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-hover cursor-pointer"
            onClick={async () => {
              await api(`/api/messages/${m.id}`, { method: "PATCH", body: { excluded: !h.excluded } });
              await loadMessages(conv.id);
            }}
          >
            {h.excluded ? <Eye size={12} /> : <EyeOff size={12} />}
            {h.excluded ? t("chat.includeInContext") : t("chat.excludeFromContext")}
          </button>
        </div>
        {h.task && <div className="mt-1.5 text-[15px] font-medium">{h.task}</div>}
        <details className="mt-1.5 text-sm text-ink/80">
          <summary className="cursor-pointer select-none text-xs text-muted hover:text-ink">{t("chat.expandMaterial", { count: m.content.length })}</summary>
          <div className="mt-3">
            <Markdown text={m.content} />
          </div>
        </details>
        <HandoffActions m={m} conv={conv} followed={followed} />
      </div>
    );
  }

  const streaming = m.status === "streaming";
  const u = m.meta.usage;
  const speaker = m.meta.speaker ?? { agentId: conv.agentId, name: conv.snapshot.name, color: conv.snapshot.color };
  const sep = t("common.listSep");
  return (
    <div className="group animate-rise">
      <div className="mb-2 flex items-center gap-2">
        <Avatar name={speaker.name} color={speaker.color} size={22} />
        <span className="text-[13px] font-medium">{speaker.name}</span>
        {m.meta.planStep && <span title={m.meta.planStep.task} className="truncate rounded-full bg-hover px-2.5 py-1 text-xs text-muted">
          {m.meta.planStep.index + 1} · {m.meta.planStep.role}
        </span>}
      </div>
      {m.meta.toolCalls && m.meta.toolCalls.length > 0 && (
        <div className="mb-2.5 space-y-1.5">
          {m.meta.toolCalls.map((tc) => (
            <details key={tc.id} className="rounded-2xl bg-white/90 px-3.5 py-2 text-xs ring-1 ring-black/6">
              <summary className="flex cursor-pointer select-none items-center gap-2 font-medium text-ink/85 hover:text-ink">
                {tc.status === "running" ? (
                  <Loader2 size={12} className="shrink-0 animate-spin text-accent" />
                ) : tc.ok ? (
                  <Check size={12} className="shrink-0 text-emerald-600" />
                ) : (
                  <X size={12} className="shrink-0 text-red-600" />
                )}
                <span>
                  {tc.status === "running"
                    ? t("chat.toolRunning", { label: tc.label })
                    : tc.ok
                      ? t("chat.toolDone", { label: tc.label })
                      : t("chat.toolFailed", { label: tc.label })}
                </span>
              </summary>
              <div className="mt-2 space-y-1.5 border-t border-line pt-2 text-[11px] text-muted">
                {tc.args && (
                  <div>
                    <span className="font-medium text-faint">{t("chat.toolArgs")}</span>
                    <span className="break-all font-mono">{tc.args.slice(0, 300)}</span>
                  </div>
                )}
                {tc.result && (
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-hover/60 p-2.5 font-sans text-[11px] leading-relaxed text-ink/85">
                    {tc.result}
                  </pre>
                )}
              </div>
            </details>
          ))}
        </div>
      )}
      {m.meta.reasoning && (
        <details className="mb-2 rounded-2xl bg-hover/60 px-3.5 py-2 text-xs text-muted">
          <summary className="cursor-pointer select-none font-medium text-muted hover:text-ink">
            {t("chat.reasoningTitle", { count: m.meta.reasoning.length })}
          </summary>
          <div className="mt-2 whitespace-pre-wrap leading-relaxed">{m.meta.reasoning}</div>
        </details>
      )}
      {m.content ? (
        <div className={cx(streaming && "caret", "transition-opacity", excluded && "opacity-45")}>
          <Markdown text={m.content} />
        </div>
      ) : streaming ? (
        <div className="flex gap-1 py-2">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-1.5 animate-bounce rounded-full bg-faint" style={{ animationDelay: `${i * 120}ms` }} />
          ))}
        </div>
      ) : null}
      {!!m.meta.requests?.length && (m.meta.requests.length > 1 || !!m.meta.toolCalls?.length) && <RequestDetails requests={m.meta.requests} />}
      {m.status === "error" && <p className="mt-2 text-sm text-red-600">{m.meta.error}</p>}
      {!streaming && (
        <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-faint">
          {m.status === "cancelled" && <span className="mr-2">{t("chat.statusCancelled")}</span>}
          {m.status === "interrupted" && (
            <span className="mr-2 text-amber-600">
              {t("chat.statusInterrupted", { reason: m.meta.error ?? t("chat.interruptedFallback") })}
            </span>
          )}
          <span className="mr-1">{m.meta.model}</span>
          {u && (
            <span title={u.source === "actual" ? t("chat.usageActualTitle") : u.source === "estimated" ? t("chat.usageEstimatedTitle") : t("chat.usageUnknownTitle")}>
              · {u.inputTokens ?? "?"} → {u.outputTokens ?? "?"} tokens
              {u.source !== "actual" && (u.source === "estimated" ? t("chat.usageEstimatedTag") :
                (m.meta.requests?.length ?? 0) > 1 ? " · " + t("context.partial") : t("chat.usageUnknownTag"))}
              {!!u.cachedInputTokens && t("chat.usageCached", { count: u.cachedInputTokens })}
            </span>
          )}
          {m.meta.memoryUsed && (m.meta.memoryUsed.summary || m.meta.memoryUsed.recalled > 0) && (
            <span title={t("chat.memoryUsedTitle")}>
              · {[m.meta.memoryUsed.summary && t("chat.memoryUsedSummary"), m.meta.memoryUsed.recalled > 0 && t("chat.memoryUsedRecalled", { count: m.meta.memoryUsed.recalled })].filter(Boolean).join(sep)}
            </span>
          )}
          {!!m.meta.trimmedCount && <span>{t("chat.trimmedCount", { count: m.meta.trimmedCount })}</span>}
          <span className="ml-1 flex transition-opacity opacity-45 group-hover:opacity-100 focus-visible:opacity-100">
            <IconButton
              label={t("common.copy")}
              className="size-7"
              onClick={() => {
                void navigator.clipboard.writeText(m.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </IconButton>
            <IconButton
              label={t("chat.saveAsMemory")}
              className="size-7"
              onClick={async () => {
                await api("/api/memories", { body: { conversationId: conv.id, agentId: speaker.agentId, scope: "agent", content: m.content.slice(0, 4000), sourceMessageId: m.id } });
                showToast(t("chat.savedToMemory", { name: speaker.name }));
              }}
            >
              <BookmarkPlus size={13} />
            </IconButton>
            {contextToggle}
          </span>
        </div>
      )}
      {excludedNote}
    </div>
  );
}

function Composer({
  conv,
  busy,
  progress,
  memory,
  onSend,
  onGroupTurn,
  onStop,
}: {
  conv: Conversation;
  busy: boolean;
  progress?: { step: number; total: number; speakerName: string; speakerColor: string };
  memory: ReturnType<typeof useConversationMemory>;
  onSend: (t: string, mem: string[], speakerAgentIds?: string[]) => void;
  onGroupTurn: (opts: { speakerAgentIds?: string[]; rounds?: number; instruction?: string; plan?: PlanRequest }) => void;
  onStop: () => void;
}) {
  const { t, locale } = useI18n();
  const isGroup = conv.kind === "group";
  const memoryPanel = useStore((s) => s.memoryPanelFor === conv.id);
  const setMemoryPanel = useStore((s) => s.setMemoryPanel);
  const draft = useStore((s) => s.drafts[conv.id]);
  const setDraft = useStore((s) => s.setDraft);
  const text = draft?.text ?? "";
  const mems = draft?.memories ?? [];
  const setText = (val: string) => setDraft(conv.id, { text: val });
  const setMems = (fn: (m: Memory[]) => Memory[]) => setDraft(conv.id, { memories: fn(useStore.getState().drafts[conv.id]?.memories ?? []) });
  const [picker, setPicker] = useState(false);
  const [groupSendMode, setGroupSendMode] = useState<"all" | "note">(conv.teamPlan ? "note" : "all");
  useEffect(() => { setGroupSendMode(conv.teamPlan ? "note" : "all"); }, [conv.teamPlan?.id]);
  const [rounds, setRounds] = useState<1 | 2 | 3>(1);
  const ref = useRef<HTMLTextAreaElement>(null);
  const providers = useStore((s) => s.providers);
  const history = useStore((s) => s.messages[conv.id]);

  const mentions = useMemo(() => (isGroup ? parseMentions(text, conv.participants) : []), [isGroup, text, conv.participants]);
  const speakers = useMemo(() => {
    if (!isGroup) return [];
    if (!mentions.length) return groupSendMode === "all" ? conv.participants : [];
    return mentions.map(id => conv.participants.find(p => p.agentId === id)!);
  }, [isGroup, mentions, groupSendMode, conv.participants]);
  const allMissing = useMemo(() => {
    const ids = isGroup
      ? [...new Set(conv.participants.map((p) => p.snapshot.providerId))]
      : [conv.snapshot.providerId];
    return ids
      .map((id) => providers.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => !!p && needsKey(p));
  }, [isGroup, conv.participants, conv.snapshot.providerId, providers]);
  const missingProviders = isGroup ? allMissing.filter(p => speakers.some(s => s.snapshot.providerId === p.id)) : allMissing;
  const keyMissing = missingProviders.length > 0;

  const inputBudget = useStore(s => s.inputBudget);
  const first = speakers[0];
  const need = useMemo(() => {
    if (!isGroup) return requiredInputTokens(conv.snapshot, history ?? [], mems, text);
    if (!first) return 0;
    return requiredInputTokens(first.snapshot, history ?? [], mems.filter(m => m.scope === "workspace" || m.agentId === first.agentId), text,
      { speaker: first, participants: conv.participants, goal: conv.groupGoal, english: !locale.startsWith("zh") });
  }, [isGroup, first, conv, history, mems, text, locale]);
  const overBudget = need > inputBudget;
  const blocked = keyMissing || overBudget;

  useEffect(() => {
    ref.current?.focus();
  }, [conv.id]);
  useEffect(() => {
    if (memoryPanel) setPicker(false);
  }, [memoryPanel]);

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || busy || blocked) return;
    if (isGroup) {
      onSend(trimmed, mems.map((m) => m.id), speakers.map(p => p.agentId));
    } else {
      onSend(trimmed, mems.map((m) => m.id));
    }
  }

  function insertMention(name: string) {
    const prefix = text && !text.endsWith(" ") && !text.endsWith("\n") ? `${text} ` : text;
    setText(`${prefix}@${name} `);
    requestAnimationFrame(() => ref.current?.focus());
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-canvas via-canvas/95 to-transparent pt-10 pb-6">
      <div className="pointer-events-auto relative mx-auto w-full max-w-[760px] px-6">
        {picker && <MemoryPicker conv={conv} chosen={mems} onPick={(m) => setMems((x) => (x.some((y) => y.id === m.id) ? x : [...x, m]))} onDeleted={(m) => setMems((x) => x.filter((y) => y.id !== m.id))} onClose={() => setPicker(false)} />}
        {!isGroup && memoryPanel && <ConversationMemoryPanel conv={conv} state={memory.state} onChange={memory.setState} onClose={() => setMemoryPanel(null)} />}
        {mems.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5 animate-fade">
            {mems.map((m) => (
              <span key={m.id} className="inline-flex max-w-60 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs shadow-sm">
                <Brain size={11} className="shrink-0 text-accent" />
                <span className="truncate">{m.content}</span>
                <button className="cursor-pointer text-faint hover:text-ink" onClick={() => setMems((x) => x.filter((y) => y.id !== m.id))}>
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {missingProviders.map((prov) => (
          <div key={prov.id} className="mb-2 rounded-2xl bg-amber-50 px-4 py-2.5 text-[13px] text-amber-900 animate-fade">
            <div className="mb-2">{t("chat.missingKeyInline", { name: prov.name })}</div>
            <KeyInput provider={prov} />
          </div>
        ))}
        {!keyMissing && need > inputBudget * 0.7 && (
          <div className={cx("mb-2 rounded-2xl px-4 py-2 text-[12px] animate-fade", overBudget ? "bg-red-50 text-red-700" : "bg-hover/70 text-muted")}>
            {t("chat.budgetPrefix", { need: need.toLocaleString(), budget: inputBudget.toLocaleString() })}
            {overBudget ? t("chat.budgetOver") : t("chat.budgetNear")}
          </div>
        )}

        {isGroup && !busy && conv.teamPlan && (
          <TeamPlanControls conv={conv} busy={busy} unsent={!!text.trim() || mems.length > 0} run={plan => onGroupTurn({ plan })} />
        )}
        {isGroup && (busy || !conv.teamPlan) && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-2xl bg-white/90 px-3 py-2 ring-1 ring-black/8 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.08)]">
            {busy ? (
              <>
                <span className="inline-flex items-center gap-2 text-xs text-ink">
                  <span className="size-2 animate-ping rounded-full" style={{ background: progress?.speakerColor ?? conv.snapshot.color }} />
                  {progress
                    ? t("chat.relayProgress", { step: progress.step, total: progress.total, name: progress.speakerName })
                    : t("chat.groupSpeaking")}
                </span>
                <Button variant="danger" className="ml-auto h-7 px-3 text-xs" onClick={onStop}>
                  <Square size={11} fill="currentColor" /> {t("chat.pauseRelay")}
                </Button>
              </>
            ) : (
              <>
                <TeamPlanControls conv={conv} busy={busy} unsent={!!text.trim()} run={plan => onGroupTurn({ plan })} />
                <div className="inline-flex items-center rounded-full bg-hover/80 p-0.5 text-xs">
                  {([1, 2, 3] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRounds(r)}
                      className={cx("rounded-full px-2 py-0.5 cursor-pointer transition-colors", rounds === r ? "bg-white font-medium text-ink shadow-xs" : "text-muted hover:text-ink")}
                    >
                      {t("chat.roundUnit", { n: r })}
                    </button>
                  ))}
                </div>
                <Button
                  variant="primary"
                  className="h-7 px-3 text-xs"
                  disabled={allMissing.length > 0}
                  onClick={() => onGroupTurn({ rounds })}
                  title={t("chat.runRoundsTitle")}
                >
                  <Play size={11} fill="currentColor" /> {t("chat.runRoundsBtn", { n: rounds })}
                </Button>
                <span className="mx-0.5 h-3.5 w-px bg-line" />
                <span className="text-[11px] text-faint">{t("chat.callOn")}</span>
                {conv.participants.map((p) => (
                  <button
                    key={p.agentId}
                    type="button"
                    disabled={allMissing.some(provider => provider.id === p.snapshot.providerId)}
                    onClick={() => onGroupTurn({ speakerAgentIds: [p.agentId] })}
                    title={t("chat.callOnTitle", { name: p.snapshot.name })}
                    className="press inline-flex items-center gap-1.5 rounded-full bg-hover/70 px-2.5 py-1 text-xs text-ink hover:bg-hover disabled:opacity-40 cursor-pointer"
                  >
                    <span className="size-1.5 rounded-full" style={{ background: p.snapshot.color }} />
                    {p.snapshot.name}
                  </button>
                ))}
              </>
            )}
          </div>
        )}

        <div className="rounded-[26px] bg-white p-2 pl-5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_40px_-12px_rgba(0,0,0,0.15)] transition-shadow focus-within:shadow-[0_1px_2px_rgba(0,0,0,0.04),0_16px_50px_-12px_rgba(0,0,0,0.22)]">
          <textarea
            ref={ref}
            data-composer
            rows={1}
            value={text}
            placeholder={conv.teamPlan ? t("plan.note") : isGroup ? t("chat.composerPlaceholderGroup") : t("chat.composerPlaceholderDirect", { name: conv.snapshot.name })}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            className="block max-h-60 min-h-[44px] w-full resize-none bg-transparent py-2.5 pr-2 text-[15px] leading-relaxed outline-none placeholder:text-faint"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(!conv.teamPlan || first) && <Button
                variant="quiet"
                onClick={() => {
                  setMemoryPanel(null);
                  setPicker((v) => !v);
                }}
                className={cx(picker && "text-ink bg-hover")}
              >
                <Brain size={14} /> {t("chat.memoryBtn")}
              </Button>}
              {!busy && (!isGroup || first) && (
                <ContextInspector key={conv.id} id={conv.id} content={text} memoryIds={mems.map(m => m.id)}
                  speakerId={first?.agentId} />
              )}
              {!isGroup ? (
                <MemoryStatusButton conv={conv} open={memoryPanel} onToggle={() => setMemoryPanel(memoryPanel ? null : conv.id)} />
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setGroupSendMode((m) => (m === "all" ? "note" : "all"))}
                    className={cx(
                      "press rounded-full px-2.5 py-1 text-xs cursor-pointer transition-colors",
                      mentions.length > 0
                        ? "bg-hover text-ink"
                        : groupSendMode === "all"
                          ? "bg-hover/80 text-ink"
                          : "text-muted hover:bg-hover/60"
                    )}
                    title={t("chat.toggleGroupModeTitle")}
                  >
                    {mentions.length > 0
                      ? t("chat.modeMentions", { count: mentions.length })
                      : groupSendMode === "all"
                        ? t("chat.modeAll")
                        : t("chat.modeNote")}
                  </button>
                  <span className="hidden sm:inline-flex items-center gap-1">
                    {conv.participants.map((p) => (
                      <button
                        key={p.agentId}
                        type="button"
                        onClick={() => insertMention(p.snapshot.name)}
                        className="rounded-full px-1.5 py-0.5 text-[11px] text-faint hover:bg-hover hover:text-ink cursor-pointer"
                      >
                        @{p.snapshot.name}
                      </button>
                    ))}
                  </span>
                </>
              )}
            </div>
            <button
              onClick={busy ? onStop : submit}
              disabled={!busy && (!text.trim() || blocked)}
              title={!busy && keyMissing ? t("chat.sendBlockedKey") : !busy && overBudget ? t("chat.sendBlockedBudget") : undefined}
              data-stop-generation={busy || undefined}
              aria-label={busy ? t("chat.stopGeneration") : t("chat.send")}
              className={cx(
                "press grid size-9 shrink-0 place-items-center rounded-full cursor-pointer disabled:cursor-default",
                busy ? "bg-ink text-white" : text.trim() && !blocked ? "bg-ink text-white hover:scale-105" : "bg-hover text-faint"
              )}
            >
              {busy ? <Square size={12} fill="currentColor" /> : <ArrowUp size={17} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function MemoryPicker({ conv, chosen, onPick, onDeleted, onClose }: { conv: Conversation; chosen: Memory[]; onPick: (m: Memory) => void; onDeleted: (m: Memory) => void; onClose: () => void }) {
  const showToast = useStore((s) => s.showToast);
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Memory[]>([]);
  const [adding, setAdding] = useState("");
  const load = (query: string) =>
    api<Memory[]>(`/api/memories?conversationId=${conv.id}&q=${encodeURIComponent(query)}`).then(setItems).catch(() => setItems([]));

  useEffect(() => {
    const timer = setTimeout(() => void load(q), 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, conv.id]);

  return (
    <div className="absolute bottom-full left-6 right-6 mb-3 rounded-3xl bg-white p-5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.25)] animate-pop">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("chat.memoryPickerSearch")}
          className="flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
        />
        <IconButton label={t("common.close")} onClick={onClose}>
          <X size={14} />
        </IconButton>
      </div>
      <div className="mt-3 max-h-52 space-y-0.5 overflow-y-auto">
        {items.length === 0 && <p className="py-3 text-xs text-faint">{t("chat.memoryPickerEmpty")}</p>}
        {items.map((m) => {
          const on = chosen.some((c) => c.id === m.id);
          return (
            <div key={m.id} className="group flex items-start gap-2 rounded-xl px-2 py-1.5 hover:bg-hover/70">
              <button onClick={() => onPick(m)} className="flex-1 text-left text-[13px] cursor-pointer">
                <span className={cx("mr-2 text-[10px] uppercase tracking-wider", m.scope === "workspace" ? "text-sky-500" : "text-accent")}>
                  {m.scope === "workspace" ? t("chat.scopeShared") : t("chat.scopeAgent")}
                </span>
                <span className="line-clamp-2">{m.content}</span>
              </button>
              {on && <Check size={13} className="mt-1 text-ink" />}
              <button
                className="mt-0.5 text-faint hover:text-red-600 opacity-45 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                title={t("chat.deleteMemoryTitle")}
                onClick={async () => {
                  await api(`/api/memories/${m.id}`, { method: "DELETE" });
                  onDeleted(m);
                  showToast(t("chat.memoryDeletedToast"));
                  void load(q);
                }}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-2 pt-3" style={{ borderTop: "1px solid var(--color-line)" }}>
        <input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          placeholder={t("chat.addMemoryPlaceholder")}
          className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
          onKeyDown={async (e) => {
            if (e.key === "Enter" && adding.trim()) {
              await api("/api/memories", { body: { conversationId: conv.id, scope: e.shiftKey ? "workspace" : "agent", content: adding } });
              setAdding("");
              void load(q);
            }
          }}
        />
        <span className="text-[11px] text-faint">{t("chat.addMemoryShortcut")}</span>
      </div>
    </div>
  );
}

function HandoffActions({ m, conv, followed }: { m: Message; conv: Conversation; followed: boolean }) {
  const { running, send, setDraft, drafts, showToast } = useStore();
  const { t } = useI18n();
  const h = m.meta.handoff!;
  const busy = !!running[conv.id];
  if (h.excluded) return <p className="mt-2 text-xs text-faint">{t("chat.handoffExcludedNote")}</p>;
  if (followed || !h.task) {
    return (
      <p className="mt-2 text-xs text-faint">
        {t("chat.handoffAddedNote")}
        {followed ? t("chat.handoffFollowedSuffix") : t("chat.handoffWaitingSuffix", { name: conv.snapshot.name })}
      </p>
    );
  }
  const draft = drafts[conv.id];
  return (
    <div className="mt-3">
      <p className="text-xs text-faint">{t("chat.handoffConfirmNote", { name: conv.snapshot.name })}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          className="h-9 px-4"
          disabled={busy}
          onClick={() =>
            void send(
              conv.id,
              h.task,
              [],
              conv.kind === "group"
                ? { keepDraft: true, speakerAgentIds: conv.participants.map((p) => p.agentId) }
                : { keepDraft: true }
            )
          }
        >
          {t("chat.startHandoffTask")}
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            const cur = draft?.text ?? "";
            setDraft(conv.id, { text: cur.trim() ? `${cur.trimEnd()}\n\n${h.task}` : h.task });
            showToast(cur.trim() ? t("chat.handoffAppended") : t("chat.handoffInserted"));
          }}
        >
          {t("chat.addToComposer")}
        </Button>
        {busy && <span className="text-xs text-muted">{t("chat.busyWait")}</span>}
      </div>
    </div>
  );
}
