"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Loader2, Sparkles, X } from "lucide-react";
import type { Conversation, Message } from "@/core/types";
import { estimateTokens } from "@/core/tokens";
import { DEFAULT_INPUT_BUDGET } from "@/core/context";
import { api, rid } from "@/lib/api";
import { useStore } from "@/lib/store";
import { AgentPicker } from "./NewTabDialog";
import { Avatar, Button, Field, IconButton, Input, Segmented, TextArea, cx } from "./ui";

function draftFrom(msgs: Message[], fallbackAgentName: string) {
  return msgs
    .map((m) =>
      m.role === "user"
        ? `**用户：**\n${m.content}`
        : m.role === "assistant"
          ? `**${m.meta.speaker?.name ?? fallbackAgentName}：**\n${m.content}`
          : `**转入资料（${m.meta.handoff?.sourceAgentName}）：**\n${m.content}`
    )
    .join("\n\n---\n\n");
}

export function HandoffPanel({ source, onClose }: { source: Conversation; onClose: () => void }) {
  const { conversations, agents, messages, openTab, setActive, loadMessages, showToast } = useStore();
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
      showToast(`已由 ${r.model} 提炼交接摘要，可直接修改后再投递`);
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
    if (!edited) setContent(draftFrom(all.filter((m) => selected.has(m.id)), source.snapshot.name));
  }, [selected, all, edited, source.snapshot.name]);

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
      showToast(`资料已放进「${r.conversation.title}」，确认任务后才会开始`);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const canSend = content.trim() && (mode === "existing" ? targetId : newAgentId);
  const targetConv = mode === "existing" ? targets.find((c) => c.id === targetId) : null;
  const newAgent = mode === "new" ? agents.find((a) => a.id === newAgentId) : null;
  const targetLabel = targetConv
    ? {
        agent: targetConv.kind === "group" ? `群聊(${targetConv.participants.length}位成员)` : targetConv.snapshot.name,
        color: targetConv.snapshot.color,
        where: `对话「${targetConv.title}」`,
      }
    : newAgent
      ? { agent: newAgent.name, color: newAgent.color, where: newTitle.trim() ? `新对话「${newTitle.trim()}」` : "新对话" }
      : null;

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/10 animate-fade" onClick={onClose} />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-[520px] flex-col bg-white shadow-[-30px_0_80px_-30px_rgba(0,0,0,0.25)] animate-slide">
        <header className="flex items-center justify-between px-7 pt-6 pb-4">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">打包交接</h3>
            <p className="text-xs text-muted">从「{source.title}」带走一份快照，目标对话不会自动调用模型</p>
          </div>
          <IconButton label="关闭" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </header>

        <div className="flex-1 space-y-8 overflow-y-auto px-7 pb-6">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-muted">交给谁</span>
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { value: "existing", label: "已打开的对话" },
                  { value: "new", label: "新对话" },
                ]}
              />
            </div>
            {mode === "existing" ? (
              <div className="-mx-2 space-y-0.5 animate-fade">
                {targets.length === 0 && <p className="px-2 text-sm text-faint">没有其他打开的对话，可以选择“新对话”交给某位助手。</p>}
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
                        {c.kind === "group" ? `协作群聊 · ${c.participants.map((p) => p.snapshot.name).join("、")}` : c.snapshot.name}
                      </span>
                    </span>
                    <Check size={15} className={cx("mr-2 transition-all", targetId === c.id ? "opacity-100" : "opacity-0")} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-5 animate-fade">
                <Input placeholder="新对话名称（可选）" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
                <AgentPicker value={newAgentId} onChange={setNewAgentId} />
              </div>
            )}
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-muted">选择内容 · {selected.size} 条</span>
              <span className="flex gap-1">
                {lastAssistant && (
                  <Button variant="quiet" onClick={() => { setEdited(false); setSelected(new Set([lastAssistant.id])); }}>
                    最新回复
                  </Button>
                )}
                <Button variant="quiet" onClick={() => { setEdited(false); setSelected(new Set(all.map((m) => m.id))); }}>一键全选</Button>
                <Button variant="quiet" onClick={() => { setEdited(false); setSelected(new Set()); }}>清空</Button>
              </span>
            </div>
            <div className="-mx-2 max-h-56 overflow-y-auto">
              {all.length === 0 && <p className="px-2 py-4 text-sm text-faint">这个 Tab 还没有内容。</p>}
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
                      {m.role === "user" ? "你" : m.role === "assistant" ? (m.meta.speaker?.name ?? source.snapshot.name) : "转入资料"}
                    </span>
                    <span className="line-clamp-2 block text-[13px] text-ink/80">{m.content}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <Field label="交接任务" hint="告诉下一个助手要基于这些资料做什么（可选）">
            <Input placeholder="例如：根据研究结论设计首页结构" value={task} onChange={(e) => setTask(e.target.value)} />
          </Field>

          <Field
            label="资料内容"
            hint={
              <span>
                约 {estimateTokens(content)} tokens · {summaryModel ? `已由 ${summaryModel} 提炼摘要` : "直接摘录，不额外调用模型"}
                {edited && !summaryModel && " · 已手动编辑"}
                {estimateTokens(content) > DEFAULT_INPUT_BUDGET * 0.6 && (
                  <span className="block text-amber-600">资料较大：交接资料会完整发送，若超过目标的输入预算（{DEFAULT_INPUT_BUDGET}），发送任务时会被拒绝，建议精简或用上方“AI 提炼摘要”。</span>
                )}
                {edited && (
                  <button
                    className="ml-2 text-ink underline underline-offset-2 cursor-pointer"
                    onClick={() => {
                      setEdited(false);
                      setSummaryModel(null);
                    }}
                  >
                    恢复为原文摘录
                  </button>
                )}
              </span>
            }
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-faint">内容太长时，可用辅助模型提炼出结论、约束和下一步</span>
              <Button variant="ghost" className="h-7 shrink-0 px-2.5 text-xs" disabled={!content.trim() || summarizing || busy} onClick={aiSummarize}>
                {summarizing ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                {summarizing ? "提炼中…" : "AI 提炼交接摘要"}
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
              <span className="shrink-0 text-muted">交给</span>
              {targetLabel ? (
                <>
                  <Avatar name={targetLabel.agent} color={targetLabel.color} size={20} />
                  <span className="truncate font-medium">{targetLabel.agent}</span>
                  <span className="truncate text-muted">· {targetLabel.where}</span>
                </>
              ) : (
                <span className="text-amber-600">还没有选择</span>
              )}
            </div>
            <Button variant="primary" className="shrink-0" disabled={!canSend || busy} onClick={deliver}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              {targetLabel ? `交接给 ${targetLabel.agent}` : "交接"} <ArrowRight size={15} />
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-faint">交接只把资料放进目标对话，不会自动开始；由你在目标对话确认后才调用模型。</p>
        </footer>
      </aside>
    </div>
  );
}
