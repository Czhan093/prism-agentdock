"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, Brain, Check, Copy, EyeOff, Eye, Loader2, Play, Plus, RefreshCw, Square, Target, Users, Wrench, X } from "lucide-react";
import type { Conversation, Memory, Message } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Markdown } from "./Markdown";
import { startersFor } from "@/core/personas";
import { KeyInput, needsKey } from "./KeyPrompt";
import { DEFAULT_INPUT_BUDGET, parseMentions, requiredInputTokens } from "@/core/context";
import { memoryOn } from "@/core/memory-chain";
import { ConversationMemoryPanel, MemoryChainNote, MemoryStatusButton, useConversationMemory } from "./ConversationMemory";
import { Avatar, Button, IconButton, Input, TextArea, cx } from "./ui";

const GROUP_STARTERS = [
  "请大家围绕目标，按顺序先各自给出初步观点和建议",
  "请帮我拆解这个任务，并明确各自负责的部分：",
  "请从各自角色出发，评审下面这个方案并指出风险：",
];

export function ChatView({ conv }: { conv: Conversation }) {
  const { messages, loadMessages, running, relayProgress, errors, send, runGroupTurn, stop, agents, refresh, showToast } = useStore();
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
      showToast("已同步群聊成员的最新设定");
      return;
    }
    // 长期记忆开关随设定一起变化时说清楚结果：已有摘要不会被删除，只是用或不用
    const was = memoryOn(conv.snapshot);
    const now = memoryOn(next.snapshot);
    showToast(was === now ? "此对话已改用新设定" : now ? "此对话已改用新设定：长期记忆已开启" : "此对话已改用新设定：长期记忆已关闭，已有摘要保留但不再使用");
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
                {conv.snapshot.name} 的设定已修改，这个对话仍使用旧设定。
                <span className="ml-1 text-faint">（v{conv.agentRevision} → v{agent!.revision}）</span>
              </span>
              <button onClick={applyLatest} className="press shrink-0 rounded-full bg-white px-3 py-1 font-medium text-ink ring-1 ring-black/15 hover:ring-black/30 cursor-pointer">
                将新设定用于此对话
              </button>
            </div>
          )}
          {list && list.length === 0 && <Empty conv={conv} />}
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
        onSend={(t, mem, speakerAgentIds) => {
          stick.current = true;
          void send(conv.id, t, mem, speakerAgentIds !== undefined ? { speakerAgentIds } : undefined);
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
      showToast("协作目标已更新，之后的发言会按新目标推进");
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
      showToast("群聊成员与发言顺序已更新");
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
        body: { name: tplName.trim(), goal: conv.groupGoal, agentIds: conv.participants.map((p) => p.agentId) },
      });
      await refresh();
      setPanel("none");
      showToast(`已保存为小组模板「${tplName.trim()}」，下次新建群聊可一键拉起`);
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
        <span className="text-[11px] font-medium uppercase tracking-wider text-faint">协作顺序</span>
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
              <span className="text-[10px] opacity-60">{idx + 1}</span>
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
              <RefreshCw size={11} /> 同步新设定 ({outdatedCount})
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => togglePanel("members")}
            className={cx("press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs cursor-pointer disabled:opacity-40", panel === "members" ? "bg-hover text-ink font-medium" : "text-muted hover:bg-hover hover:text-ink")}
          >
            <Users size={12} /> 管理成员
          </button>
          <button
            type="button"
            onClick={() => togglePanel("goal")}
            className={cx("press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs cursor-pointer", panel === "goal" ? "bg-hover text-ink font-medium" : "text-muted hover:bg-hover hover:text-ink")}
          >
            <Target size={12} /> {conv.groupGoal ? "目标" : "设目标"}
          </button>
          <button
            type="button"
            onClick={() => togglePanel("template")}
            className={cx("press inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs cursor-pointer", panel === "template" ? "bg-hover text-ink font-medium" : "text-muted hover:bg-hover hover:text-ink")}
          >
            <Bookmark size={12} /> 存为模板
          </button>
        </span>
      </div>

      {panel === "none" && conv.groupGoal && <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted">{conv.groupGoal}</p>}

      {panel === "goal" && (
        <div className="mt-3 space-y-2 border-t border-line pt-3 animate-fade">
          <TextArea
            className="min-h-20 text-xs"
            placeholder="写清楚大家一起推进的目标、分工或发言规则…"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <div className="flex justify-end gap-1.5">
            <Button variant="quiet" onClick={() => { setGoal(conv.groupGoal ?? ""); setPanel("none"); }}>
              取消
            </Button>
            <Button variant="primary" className="h-8 px-3 text-xs" disabled={saving} onClick={saveGoal}>
              保存目标
            </Button>
          </div>
        </div>
      )}

      {panel === "members" && (
        <div className="mt-3 space-y-3 border-t border-line pt-3 animate-fade">
          <div className="text-xs text-muted">调整发言顺序，或随时拉入/移出成员（至少保留 2 位；已有成员保持原设定快照）。</div>
          <div className="space-y-1">
            {memberIds.map((id, idx) => {
              const part = conv.participants.find((p) => p.agentId === id);
              const ag = agents.find((a) => a.id === id);
              const name = part?.snapshot.name ?? ag?.name ?? "已删除助手";
              const color = part?.snapshot.color ?? ag?.color ?? "#6366f1";
              return (
                <div key={id} className="flex items-center gap-2 rounded-xl bg-hover/60 px-2.5 py-1.5 text-xs">
                  <span className="grid size-4 place-items-center rounded-full bg-ink text-[10px] font-semibold text-white">{idx + 1}</span>
                  <Avatar name={name} color={color} size={20} />
                  <span className="flex-1 truncate font-medium">{name}</span>
                  <button type="button" disabled={idx === 0} onClick={() => moveMember(id, -1)} aria-label="上移" className="rounded p-1 text-muted hover:bg-white hover:text-ink disabled:opacity-25 cursor-pointer">
                    <ArrowUp size={12} />
                  </button>
                  <button type="button" disabled={idx === memberIds.length - 1} onClick={() => moveMember(id, 1)} aria-label="下移" className="rounded p-1 text-muted hover:bg-white hover:text-ink disabled:opacity-25 cursor-pointer">
                    <ArrowDown size={12} />
                  </button>
                  <button
                    type="button"
                    disabled={memberIds.length <= 2}
                    onClick={() => setMemberIds((prev) => prev.filter((x) => x !== id))}
                    className="rounded px-2 py-0.5 text-[11px] text-muted hover:bg-white hover:text-red-600 disabled:opacity-25 cursor-pointer"
                  >
                    移出
                  </button>
                </div>
              );
            })}
          </div>
          {addableAgents.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] text-faint">点击拉入其他助手：</div>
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
            <Button variant="quiet" onClick={() => setPanel("none")}>取消</Button>
            <Button variant="primary" className="h-8 px-3 text-xs" disabled={saving || memberIds.length < 2} onClick={saveMembers}>
              保存成员
            </Button>
          </div>
        </div>
      )}

      {panel === "template" && (
        <div className="mt-3 space-y-2 border-t border-line pt-3 animate-fade">
          <div className="text-xs text-muted">将当前成员组合、发言顺序和协作目标保存为常用模板，下次点“新建 → 协作群聊”即可一键开群。</div>
          <div className="flex items-center gap-2">
            <Input value={tplName} onChange={(e) => setTplName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void saveAsTemplate()} placeholder="模板名称，例如：产品三人评审组" />
            <Button variant="quiet" onClick={() => setPanel("none")}>取消</Button>
            <Button variant="primary" className="h-8 shrink-0 px-3 text-xs" disabled={saving || !tplName.trim()} onClick={saveAsTemplate}>
              保存模板
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Empty({ conv }: { conv: Conversation }) {
  const personas = useStore((s) => s.personas);
  const setDraft = useStore((s) => s.setDraft);
  const isGroup = conv.kind === "group";
  const templateKey = personas.find((p) => p.id === conv.snapshot.personaId)?.templateKey ?? null;
  const starters = isGroup ? GROUP_STARTERS : startersFor(conv.snapshot.persona ?? "", templateKey);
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
          ? conv.groupGoal || `共 ${conv.participants.length} 位助手参与协作：由你给出任务或指导，按需点名或按顺序推进多轮讨论。`
          : (conv.snapshot.persona || conv.snapshot.role || "").split("\n")[0] || "准备好了，随时开始。"}
      </p>
      <div className="mt-8 flex max-w-xl flex-wrap justify-center gap-2">
        {starters.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setDraft(conv.id, { text: t });
              requestAnimationFrame(() => {
                const ta = document.querySelector<HTMLTextAreaElement>("main textarea[data-composer]");
                ta?.focus();
                ta?.setSelectionRange(t.length, t.length);
              });
            }}
            data-starter
            className="press rounded-full bg-white px-3.5 py-1.5 text-[13px] text-ink/80 ring-1 ring-black/10 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:text-ink hover:ring-black/25 cursor-pointer"
          >
            {t}
          </button>
        ))}
      </div>
      <p className="mt-6 text-xs text-faint">
        {isGroup
          ? "发消息时可用 @助手名 指定回复人，或直接按顺序推进讨论 · 随时可暂停并插话指导"
          : `点建议会放进输入框，可修改后再发送 · Enter 发送，Shift+Enter 换行 · ${conv.snapshot.model} · 历史仅保存在本机`}
      </p>
    </div>
  );
}

function MessageItem({ m, conv, followed, summarizedTo, onContextChange }: { m: Message; conv: Conversation; followed: boolean; summarizedTo: number; onContextChange: () => void }) {
  const { loadMessages, showToast } = useStore();
  const [copied, setCopied] = useState(false);

  // 普通消息也可以移出上下文：不发送给模型、不参与摘要整理，原文保留，可随时放回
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
    showToast(excluded ? "已放回上下文" : "已移出上下文，之后不会发送给模型；原文仍保存");
  }
  const contextToggle = (
    <IconButton label={excluded ? "放回上下文" : "移出上下文"} className="size-7" onClick={toggleExcluded}>
      {excluded ? <Eye size={13} /> : <EyeOff size={13} />}
    </IconButton>
  );
  const excludedNote = excluded && (
    <p data-excluded-note className="mt-1 text-xs text-faint">
      已移出上下文：不会发送给模型，也不参与摘要整理；原文仍保存，可随时放回。
      {m.sequence <= summarizedTo && "这条消息在已整理的范围内，如果摘要里还有它的内容，可在“长期记忆”里修改摘要或从原文重新整理。"}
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
          <span className="font-medium text-ink">转入资料</span>
          <span>来自「{h.sourceTitle}」· {h.sourceAgentName}</span>
          <button
            className="press ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 opacity-45 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-hover cursor-pointer"
            onClick={async () => {
              await api(`/api/messages/${m.id}`, { method: "PATCH", body: { excluded: !h.excluded } });
              await loadMessages(conv.id);
            }}
          >
            {h.excluded ? <Eye size={12} /> : <EyeOff size={12} />}
            {h.excluded ? "放回上下文" : "移出上下文"}
          </button>
        </div>
        {h.task && <div className="mt-1.5 text-[15px] font-medium">{h.task}</div>}
        <details className="mt-1.5 text-sm text-ink/80">
          <summary className="cursor-pointer select-none text-xs text-muted hover:text-ink">展开资料（{m.content.length} 字）</summary>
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
  return (
    <div className="group animate-rise">
      <div className="mb-2 flex items-center gap-2">
        <Avatar name={speaker.name} color={speaker.color} size={22} />
        <span className="text-[13px] font-medium">{speaker.name}</span>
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
                  {tc.status === "running" ? `正在使用工具：${tc.label}…` : tc.ok ? `已调用工具：${tc.label}` : `工具调用失败：${tc.label}`}
                </span>
              </summary>
              <div className="mt-2 space-y-1.5 border-t border-line pt-2 text-[11px] text-muted">
                {tc.args && (
                  <div>
                    <span className="font-medium text-faint">参数：</span>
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
            思考过程（{m.meta.reasoning.length} 字）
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
      {m.status === "error" && <p className="mt-2 text-sm text-red-600">{m.meta.error}</p>}
      {!streaming && (
        <div className="mt-2 flex items-center gap-1 text-xs text-faint">
          {m.status === "cancelled" && <span className="mr-2">已停止</span>}
          {m.status === "interrupted" && <span className="mr-2 text-amber-600">{m.meta.error ?? "生成中断"}，已保留部分内容</span>}
          <span className="mr-1">{m.meta.model}</span>
          {u && (
            <span title={u.source === "actual" ? "提供商回传用量" : u.source === "estimated" ? "本地估算，非账单" : "用量未知"}>
              · {u.inputTokens ?? "?"} → {u.outputTokens ?? "?"} tokens
              {u.source !== "actual" && (u.source === "estimated" ? "（估算）" : "（未知）")}
              {!!u.cachedInputTokens && ` · 缓存 ${u.cachedInputTokens}`}
            </span>
          )}
          {m.meta.memoryUsed && (m.meta.memoryUsed.summary || m.meta.memoryUsed.recalled > 0) && (
            <span title="长期记忆：较早对话的摘要与相关记忆由本机挑选，原文完整保存">
              · {[m.meta.memoryUsed.summary && "参考了较早对话的摘要", m.meta.memoryUsed.recalled > 0 && `调用 ${m.meta.memoryUsed.recalled} 条记忆`].filter(Boolean).join("、")}
            </span>
          )}
          {!!m.meta.trimmedCount && <span>· {m.meta.trimmedCount} 条较早消息未进入上下文</span>}
          <span className="ml-1 flex transition-opacity opacity-45 group-hover:opacity-100 focus-visible:opacity-100">
            <IconButton
              label="复制"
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
              label="存为记忆"
              className="size-7"
              onClick={async () => {
                await api("/api/memories", { body: { conversationId: conv.id, agentId: speaker.agentId, scope: "agent", content: m.content.slice(0, 4000), sourceMessageId: m.id } });
                showToast(`已存入 ${speaker.name} 的记忆`);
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
  onGroupTurn: (opts: { speakerAgentIds?: string[]; rounds?: number; instruction?: string }) => void;
  onStop: () => void;
}) {
  const isGroup = conv.kind === "group";
  // “此对话的长期记忆”面板与记忆选择共用输入框上方的位置，同一时间只显示一个
  const memoryPanel = useStore((s) => s.memoryPanelFor === conv.id);
  const setMemoryPanel = useStore((s) => s.setMemoryPanel);
  // 草稿与已选记忆按会话 ID 保存在 store：切换 Tab 不丢失、不串用；成功提交后由 store 清理
  const draft = useStore((s) => s.drafts[conv.id]);
  const setDraft = useStore((s) => s.setDraft);
  const text = draft?.text ?? "";
  const mems = draft?.memories ?? [];
  const setText = (t: string) => setDraft(conv.id, { text: t });
  const setMems = (fn: (m: Memory[]) => Memory[]) => setDraft(conv.id, { memories: fn(useStore.getState().drafts[conv.id]?.memories ?? []) });
  const [picker, setPicker] = useState(false);
  // 群聊发送默认行为：全员按序回复 1 轮（如果输入了 @助手名 则优先按 @提及 路由），也可切为“仅发指导”
  const [groupSendMode, setGroupSendMode] = useState<"all" | "note">("all");
  const [rounds, setRounds] = useState<1 | 2 | 3>(1);
  const ref = useRef<HTMLTextAreaElement>(null);
  const providers = useStore((s) => s.providers);
  const history = useStore((s) => s.messages[conv.id]);

  // 检查当前对话（或群聊全部成员）是否有未加载的云端 API 密钥
  const missingProviders = useMemo(() => {
    const ids = isGroup
      ? [...new Set(conv.participants.map((p) => p.snapshot.providerId))]
      : [conv.snapshot.providerId];
    return ids
      .map((id) => providers.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => !!p && needsKey(p));
  }, [isGroup, conv.participants, conv.snapshot.providerId, providers]);
  const keyMissing = missingProviders.length > 0;

  // 发送前估算本次必需内容（与服务端同一套估算）：身份设定 + 上下文中的交接资料 + 所选记忆 + 本条消息
  const need = useMemo(() => requiredInputTokens(conv.snapshot, history ?? [], mems, text), [conv.snapshot, history, mems, text]);
  const overBudget = need > DEFAULT_INPUT_BUDGET;
  const mentions = useMemo(() => (isGroup ? parseMentions(text, conv.participants) : []), [isGroup, text, conv.participants]);
  const blocked = (isGroup && groupSendMode === "note" && mentions.length === 0 ? false : keyMissing) || overBudget;

  useEffect(() => {
    ref.current?.focus();
  }, [conv.id]);
  useEffect(() => {
    if (memoryPanel) setPicker(false);
  }, [memoryPanel]);

  function submit() {
    const t = text.trim();
    if (!t || busy || blocked) return;
    if (isGroup) {
      const speakers = mentions.length > 0 ? mentions : groupSendMode === "all" ? conv.participants.map((p) => p.agentId) : [];
      onSend(t, mems.map((m) => m.id), speakers);
    } else {
      onSend(t, mems.map((m) => m.id));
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
            <div className="mb-2">「{prov.name}」的 API Key 尚未加载（密钥只在内存中，程序重启后需要重新填写），填写后才能发言。</div>
            <KeyInput provider={prov} />
          </div>
        ))}
        {!keyMissing && need > DEFAULT_INPUT_BUDGET * 0.7 && (
          <div className={cx("mb-2 rounded-2xl px-4 py-2 text-[12px] animate-fade", overBudget ? "bg-red-50 text-red-700" : "bg-hover/70 text-muted")}>
            本次必需内容约 {need.toLocaleString()} / {DEFAULT_INPUT_BUDGET.toLocaleString()} tokens（身份设定、交接资料、所选记忆和本条消息）。
            {overBudget ? " 超过输入预算，发送会被拒绝：可以在资料卡上“移出上下文”、减少所选记忆，或缩短消息。" : " 较早的普通消息会在需要时自动不再发送。"}
          </div>
        )}

        {isGroup && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-2xl bg-white/90 px-3 py-2 ring-1 ring-black/8 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.08)]">
            {busy ? (
              <>
                <span className="inline-flex items-center gap-2 text-xs text-ink">
                  <span className="size-2 animate-ping rounded-full" style={{ background: progress?.speakerColor ?? conv.snapshot.color }} />
                  {progress
                    ? `正在推进第 ${progress.step}/${progress.total} 位：${progress.speakerName} 发言中…`
                    : "群聊发言中…"}
                </span>
                <Button variant="danger" className="ml-auto h-7 px-3 text-xs" onClick={onStop}>
                  <Square size={11} fill="currentColor" /> 暂停推进
                </Button>
              </>
            ) : (
              <>
                <span className="text-[11px] font-medium text-faint">监督推进</span>
                <div className="inline-flex items-center rounded-full bg-hover/80 p-0.5 text-xs">
                  {([1, 2, 3] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRounds(r)}
                      className={cx("rounded-full px-2 py-0.5 cursor-pointer transition-colors", rounds === r ? "bg-white font-medium text-ink shadow-xs" : "text-muted hover:text-ink")}
                    >
                      {r}轮
                    </button>
                  ))}
                </div>
                <Button
                  variant="primary"
                  className="h-7 px-3 text-xs"
                  disabled={keyMissing}
                  onClick={() => onGroupTurn({ rounds })}
                  title="让群内成员按既定顺序互相讨论推进，随时可点暂停"
                >
                  <Play size={11} fill="currentColor" /> 按顺序讨论 {rounds} 轮
                </Button>
                <span className="mx-0.5 h-3.5 w-px bg-line" />
                <span className="text-[11px] text-faint">点名：</span>
                {conv.participants.map((p) => (
                  <button
                    key={p.agentId}
                    type="button"
                    disabled={keyMissing}
                    onClick={() => onGroupTurn({ speakerAgentIds: [p.agentId] })}
                    title={`立即让 ${p.snapshot.name} 发言`}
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
            placeholder={isGroup ? "输入指导或任务（可 @助手名 指定回复，或直接发给全员讨论）" : `给 ${conv.snapshot.name} 发消息`}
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
              <Button
                variant="quiet"
                onClick={() => {
                  setMemoryPanel(null);
                  setPicker((v) => !v);
                }}
                className={cx(picker && "text-ink bg-hover")}
              >
                <Brain size={14} /> 记忆
              </Button>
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
                    title="切换发消息后的默认动作"
                  >
                    {mentions.length > 0
                      ? `将由 @提及 (${mentions.length}位) 回复`
                      : groupSendMode === "all"
                        ? "发送后：全员按序讨论"
                        : "发送后：仅发指导（不触发发言）"}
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
              title={!busy && keyMissing ? "需要先加载 API Key" : !busy && overBudget ? "超过输入预算" : undefined}
              aria-label={busy ? "停止生成" : "发送"}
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
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Memory[]>([]);
  const [adding, setAdding] = useState("");
  const load = (query: string) =>
    api<Memory[]>(`/api/memories?conversationId=${conv.id}&q=${encodeURIComponent(query)}`).then(setItems).catch(() => setItems([]));

  useEffect(() => {
    const t = setTimeout(() => void load(q), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, conv.id]);

  return (
    <div className="absolute bottom-full left-6 right-6 mb-3 rounded-3xl bg-white p-5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.25)] animate-pop">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索这个助手可访问的记忆…"
          className="flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
        />
        <IconButton label="关闭" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </div>
      <div className="mt-3 max-h-52 space-y-0.5 overflow-y-auto">
        {items.length === 0 && <p className="py-3 text-xs text-faint">没有匹配的记忆。记忆只在你选择后才会加入本次请求。</p>}
        {items.map((m) => {
          const on = chosen.some((c) => c.id === m.id);
          return (
            <div key={m.id} className="group flex items-start gap-2 rounded-xl px-2 py-1.5 hover:bg-hover/70">
              <button onClick={() => onPick(m)} className="flex-1 text-left text-[13px] cursor-pointer">
                <span className={cx("mr-2 text-[10px] uppercase tracking-wider", m.scope === "workspace" ? "text-sky-500" : "text-accent")}>
                  {m.scope === "workspace" ? "共享" : "助手"}
                </span>
                <span className="line-clamp-2">{m.content}</span>
              </button>
              {on && <Check size={13} className="mt-1 text-ink" />}
              <button
                className="mt-0.5 text-faint hover:text-red-600 opacity-45 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                title="删除记忆"
                onClick={async () => {
                  await api(`/api/memories/${m.id}`, { method: "DELETE" });
                  onDeleted(m);
                  showToast("已删除这条记忆，之后不会再被调用；聊天原文和对话摘要不受影响");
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
          placeholder="新增一条记忆，例如：我偏好简洁的回答"
          className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
          onKeyDown={async (e) => {
            if (e.key === "Enter" && adding.trim()) {
              await api("/api/memories", { body: { conversationId: conv.id, scope: e.shiftKey ? "workspace" : "agent", content: adding } });
              setAdding("");
              void load(q);
            }
          }}
        />
        <span className="text-[11px] text-faint">Enter 存为助手记忆 · Shift+Enter 共享</span>
      </div>
    </div>
  );
}

/**
 * 交接资料卡下方的状态与操作。
 * 状态只依据可靠信息：是否被移出上下文、之后是否已有你发出的消息；不伪造“已处理”。
 * 有交接任务且还没开始时，提供显式操作：点击才调用模型；加入输入框时与已有草稿合并，不覆盖。
 */
function HandoffActions({ m, conv, followed }: { m: Message; conv: Conversation; followed: boolean }) {
  const { running, send, setDraft, drafts, showToast } = useStore();
  const h = m.meta.handoff!;
  const busy = !!running[conv.id];
  if (h.excluded) return <p className="mt-2 text-xs text-faint">已移出上下文，之后的请求不会包含这份资料。</p>;
  if (followed || !h.task) {
    return (
      <p className="mt-2 text-xs text-faint">
        资料已加入上下文{followed ? "，之后的对话都会参考它。" : `。在下方输入任务并发送后，${conv.snapshot.name} 才会开始处理。`}
      </p>
    );
  }
  const draft = drafts[conv.id];
  return (
    <div className="mt-3">
      <p className="text-xs text-faint">资料已加入上下文。确认交接任务后，{conv.snapshot.name} 才会开始处理。</p>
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
          按交接任务开始
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            const cur = draft?.text ?? "";
            setDraft(conv.id, { text: cur.trim() ? `${cur.trimEnd()}\n\n${h.task}` : h.task });
            showToast(cur.trim() ? "已把任务追加到输入框（保留了原有内容）" : "已把任务放进输入框，可修改后发送");
          }}
        >
          加入输入框
        </Button>
        {busy && <span className="text-xs text-muted">正在生成，完成后可开始</span>}
      </div>
    </div>
  );
}
