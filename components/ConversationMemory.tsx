"use client";
import { useCallback, useEffect, useState } from "react";
import { History, Loader2, X } from "lucide-react";
import type { Conversation } from "@/core/types";
import { memoryOn, type ConversationMemoryState } from "@/core/memory-chain";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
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
  const latest = state?.episodes[state.episodes.length - 1];
  if (!state || (!latest && !state.clearedTo)) return null;
  const enabled = memoryOn(conv.snapshot);
  const text = latest
    ? enabled
      ? `长期记忆已开启：第 1–${latest.seqTo} 条消息已整理为摘要，回答时会参考它；原文仍完整保存在下方。`
      : `这个对话已关闭长期记忆：第 1–${latest.seqTo} 条消息的摘要仍保留在本机，但回答时不会参考它，也不再整理新的内容；原文仍完整保存在下方。`
    : `第 1–${state.clearedTo} 条消息的摘要已清除，回答不再参考摘要；原文仍完整保存在下方。`;
  return (
    <div data-memory-note className="mb-6 flex items-center gap-3 rounded-2xl bg-hover/50 px-4 py-2.5 text-[13px] text-muted animate-fade">
      <span className="min-w-0 flex-1">{text}</span>
      <button onClick={onManage} className="press shrink-0 rounded-full bg-white px-3 py-1 font-medium text-ink ring-1 ring-black/15 hover:ring-black/30 cursor-pointer">
        查看与管理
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
  const save = () => run(() => api<ConversationMemoryState>(url, { method: "PATCH", body: { summary: text } }), "摘要已修改，之后的回答参考改后的文字");
  const clear = () => run(() => api<ConversationMemoryState>(url, { method: "DELETE" }), "摘要已清除，聊天原文保留");
  const rebuildNow = () => run(() => api<ConversationMemoryState>(url, { method: "POST", body: {} }), "已按聊天原文重新整理摘要");
  const open = (m: typeof mode) => {
    setErr("");
    setMode(m);
  };
  // 从原文重新整理：有整理过的范围（现有摘要或清除后的空缺）并且长期记忆开启时可用
  const rebuildButton = rebuild && enabled && (
    <Button variant="quiet" disabled={state?.organizing} onClick={() => open("rebuild")}>
      从原文重新整理
    </Button>
  );

  return (
    <div role="dialog" aria-label="此对话的长期记忆" data-memory-panel className="absolute bottom-full left-6 right-6 mb-3 max-h-[70vh] overflow-y-auto rounded-3xl bg-white p-5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.25)] animate-pop">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">此对话的长期记忆</h3>
        <span data-memory-state className={cx("rounded-full px-2 py-0.5 text-[11px] font-medium", enabled ? "bg-emerald-50 text-emerald-700" : "bg-hover text-muted")}>{enabled ? "已开启" : "已关闭"}</span>
        <span className="flex-1" />
        <IconButton label="关闭" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-muted">
        {enabled
          ? "较早的对话快要移出上下文时，会在后台整理成摘要并记住长期事实（偶尔调用一次模型）；每次回答会参考最新摘要，并在本机挑出相关记忆一起发送。"
          : "不整理摘要；回答时不使用已有摘要，也不自动调用记忆。你在输入框“记忆”里手动选中的记忆，仍会随那一条消息发送。"}
      </p>
      {agent && agentEnabled !== enabled && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-900">
          {agent.name} 现在的设定是{agentEnabled ? "开启" : "关闭"}长期记忆，还没有用于这个对话。点对话顶部的“将新设定用于此对话”后才生效。
        </p>
      )}
      <p className="mt-2 text-xs leading-relaxed text-faint">开关在“助手”页的助手设定里。修改后，已有的对话要点“将新设定用于此对话”才会改用新设定。</p>

      <div className="mt-4 pt-4" style={{ borderTop: "1px solid var(--color-line)" }}>
        <div className="flex items-center gap-2 text-[13px] font-medium">
          摘要
          {latest && <span className="font-normal text-faint">第 1–{latest.seqTo} 条消息 · 更新于 {new Date(latest.createdAt).toLocaleString()}</span>}
          {(state?.organizing || (busy && mode === "rebuild")) && (
            <span data-memory-organizing className="inline-flex items-center gap-1 font-normal text-faint">
              <Loader2 size={12} className="animate-spin" /> {busy && mode === "rebuild" ? "正在按原文重新整理，请稍候" : "正在后台整理较早的对话"}
            </span>
          )}
        </div>

        {!state && <p className="mt-2 text-[13px] text-faint">正在读取…</p>}
        {state && !latest && (
          <>
            <p data-memory-empty className="mt-2 text-[13px] leading-relaxed text-muted">
              {state.clearedTo
                ? `摘要已清除（原来覆盖第 1–${state.clearedTo} 条消息）。这部分不会被自动重新整理${enabled ? "；之后新增的对话积累到一定量时会另外整理" : ""}。聊天原文仍完整保存。`
                : enabled
                  ? "还没有摘要。对话变长、较早的内容快要移出上下文时才会整理。"
                  : "没有摘要。"}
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
              修改摘要
            </Button>
            {rebuildButton}
            <Button variant="quiet" className="hover:text-red-600" onClick={() => open("clear")}>
              清除摘要
            </Button>
            <span className="text-xs text-faint">{enabled ? "回答时会参考这份摘要。" : "长期记忆已关闭，这份摘要目前不会被使用。"}</span>
          </div>
        )}

        {latest && mode === "edit" && (
          <div className="mt-2">
            <textarea
              autoFocus
              aria-label="摘要内容"
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="block min-h-28 w-full resize-y rounded-xl bg-hover/50 px-3 py-2 text-[13px] leading-relaxed outline-none ring-1 ring-black/10 focus:ring-ink/40"
            />
            <p className="mt-2 text-xs leading-relaxed text-faint">
              保存后，回答参考的就是改后的文字，之前整理的旧摘要一并删除；覆盖的消息范围不变，聊天原文不受影响。
              <span className={cx("ml-1", text.length > SUMMARY_MAX && "text-red-600")}>
                {text.length} / {SUMMARY_MAX}
              </span>
            </p>
            <div className="mt-2 flex items-center gap-2">
              <Button variant="primary" className="h-9 px-4" disabled={busy || !text.trim() || text.length > SUMMARY_MAX || text.trim() === latest.summary} onClick={save}>
                保存修改
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setMode("view")}>
                取消
              </Button>
            </div>
          </div>
        )}

        {latest && mode === "clear" && (
          <div data-memory-clear-confirm className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-[12px] leading-relaxed text-red-900">
            <div className="font-medium">清除这个对话的摘要？</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li>回答不再参考这份摘要。</li>
              <li>聊天原文不受影响，仍完整保存在对话里；其中放得进输入预算的最近部分照常发给模型，放不下的不发送。不想让某条消息再发给模型，可以在那条消息上点“移出上下文”。</li>
              <li>已清除的范围（第 1–{latest.seqTo} 条消息）不会被自动重新整理，摘要不会自己回来{enabled ? "；之后新增的对话积累够了会另外整理。想要回摘要时，可以在这里点“从原文重新整理”" : ""}。</li>
              <li>记忆库里已经自动记住的条目不会被删除，需要时到“记忆库”单独删除。</li>
              <li>清除后，这份摘要的文字会从数据库文件中抹去；此前创建的备份里仍有，不需要时可在“设置 → 数据与备份”删除旧备份。</li>
            </ul>
            <div className="mt-2 flex items-center gap-2">
              <Button variant="danger" className="h-8 bg-white" disabled={busy} onClick={clear}>
                确认清除
              </Button>
              <Button variant="ghost" className="h-8" disabled={busy} onClick={() => setMode("view")}>
                取消
              </Button>
            </div>
          </div>
        )}

        {rebuild && mode === "rebuild" && (
          <div data-memory-rebuild-confirm className="mt-3 rounded-xl bg-hover/70 px-3 py-2.5 text-[12px] leading-relaxed text-ink/80">
            <div className="font-medium">按聊天原文重新整理第 1–{rebuild.seqTo} 条消息？</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li>
                会调用 {rebuild.calls} 次模型，把这部分原文（约 {rebuild.tokens.toLocaleString()} tokens）发给「{conv.snapshot.model}」，产生相应用量；需要几秒到几十秒。
              </li>
              <li>新摘要完全按原文重写并替换现在的摘要：之前手动改掉或清除的内容，只要原文还在上下文里，就会重新出现。</li>
              <li>已“移出上下文”的消息不参与整理。</li>
              <li>不会往记忆库新增自动记忆，已删除的记忆不会回来。</li>
              <li>聊天原文不受影响；失败时保留现在的摘要。</li>
            </ul>
            <div className="mt-2 flex items-center gap-2">
              <Button variant="primary" className="h-8 px-4" disabled={busy} onClick={rebuildNow}>
                {busy && <Loader2 size={13} className="animate-spin" />}
                开始重新整理
              </Button>
              <Button variant="ghost" className="h-8" disabled={busy} onClick={() => setMode("view")}>
                取消
              </Button>
            </div>
          </div>
        )}
        {err && <p role="alert" className="mt-2 text-sm text-red-600">{err}</p>}
      </div>

      <div className="mt-4 flex items-center gap-2 pt-3 text-xs text-faint" style={{ borderTop: "1px solid var(--color-line)" }}>
        <span className="flex-1">自动记住的事实保存在记忆库，和摘要分开管理：删除其中一条不会改动这里的摘要。</span>
        <Button
          variant="quiet"
          onClick={() => {
            onClose();
            setView("memory");
          }}
        >
          打开记忆库
        </Button>
      </div>
    </div>
  );
}

/** 输入框下方的状态按钮：随时能看到这个对话的长期记忆是开是关，点击打开管理面板 */
export function MemoryStatusButton({ conv, open, onToggle }: { conv: Conversation; open: boolean; onToggle: () => void }) {
  const enabled = memoryOn(conv.snapshot);
  return (
    <Button
      variant="quiet"
      data-memory-status
      aria-expanded={open}
      title={enabled ? "这个对话会自动整理较早的内容，并在回答时自动调用摘要和相关记忆。点击查看与管理摘要" : "这个对话不自动整理，也不自动调用摘要和记忆。点击查看详情"}
      onClick={onToggle}
      className={cx(open && "text-ink bg-hover", !enabled && "text-muted")}
    >
      <History size={14} /> 长期记忆：{enabled ? "已开启" : "已关闭"}
    </Button>
  );
}
