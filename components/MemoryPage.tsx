"use client";
import { useEffect, useState } from "react";
import { Pin, PinOff, Plus, Search, Trash2 } from "lucide-react";
import type { Conversation, Memory } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Avatar, Button, IconButton, cx } from "./ui";

/** 记忆库：查看与管理全部记忆。模型请求时仍只使用你在对话中选中的、对该助手可见的记忆。 */
export function MemoryPage() {
  const { agents, conversations, showToast, openTab, setActive, setView, setMemoryPanel } = useStore();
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
    const t = setTimeout(() => void load(q), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, blockedView]);

  async function add() {
    setErr("");
    try {
      await api("/api/memories", { body: { scope: target === "workspace" ? "workspace" : "agent", agentId: target === "workspace" ? undefined : target, content: text } });
      setText("");
      showToast("已添加记忆");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  /**
   * 删除单条记忆：只影响记忆库里的这一条；来源对话有摘要时，删除后提示去哪里管理摘要。
   * block：同时加入“不再记住”名单，之后整理对话时相同或很相近的内容不会再自动存入记忆库。
   */
  async function remove(m: Memory, block = false) {
    setArmed(null);
    try {
      await api(`/api/memories/${m.id}${block ? "?block=1" : ""}`, { method: "DELETE" });
    } catch (e) {
      showToast((e as Error).message);
      return;
    }
    if (block || m.source?.hasSummary) setDeleted({ blocked: block, source: m.source });
    else showToast("已删除这条记忆，之后不会再被调用");
    await load();
  }
  /** 移出“不再记住”名单：文字随之抹去 */
  async function unblock(m: Memory) {
    try {
      await api(`/api/memories/${m.id}`, { method: "DELETE" });
    } catch (e) {
      showToast((e as Error).message);
      return;
    }
    showToast("已移出名单并抹去文字；之后的对话再提到时可能重新自动记住");
    await load();
  }
  /** 打开来源对话，并直接显示“此对话的长期记忆”面板 */
  async function manageSummary(conversationId: string) {
    const c = conversations.find((x) => x.id === conversationId);
    if (!c) return showToast("这个对话已经不存在");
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
        <h1 className="text-2xl font-semibold tracking-tight">记忆库</h1>
        <p className="mt-1 text-sm text-muted">记忆保存在本机。开启“长期记忆”的助手每次回答时，会在本机挑出少量相关记忆一起参考（不额外调用模型）；助手只能看到自己的记忆和共享记忆。“自动记住”的条目来自对话整理，可以随时修改、固定或删除。删除只影响记忆库里的这一条：聊天原文和各个对话的摘要不会跟着改，摘要在对应对话输入框下方的“长期记忆”里查看和管理。删除时可以选择“不再自动记住”，避免同一件事被重新记住。</p>

        <div className="mt-8 rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_10px_30px_-14px_rgba(0,0,0,0.12)]">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="新增一条记忆，例如：我偏好简洁的回答"
            className="block min-h-16 w-full resize-none bg-transparent text-[15px] leading-relaxed outline-none placeholder:text-faint"
          />
          <div className="mt-3 flex items-center gap-3">
            <span className="text-xs text-muted">属于</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)} className="cursor-pointer rounded-full bg-hover px-3 py-1 text-[13px] outline-none">
              <option value="workspace">共享（所有助手）</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <span className="flex-1" />
            <Button variant="ghost" disabled={!text.trim()} onClick={add}>
              <Plus size={14} /> 添加
            </Button>
          </div>
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-1.5">
          <button className={chip(filter === "all")} onClick={() => setFilter("all")}>全部</button>
          <button className={chip(filter === "workspace")} onClick={() => setFilter("workspace")}>共享</button>
          <button className={chip(filter === "auto")} onClick={() => setFilter("auto")}>自动记住的</button>
          {agents.map((a) => (
            <button key={a.id} className={chip(filter === a.id)} onClick={() => setFilter(a.id)}>
              {a.name}
            </button>
          ))}
          <button className={chip(blockedView)} onClick={() => setFilter("blocked")} title="删除时选了“不再自动记住”的内容">
            不再记住的
          </button>
          <span className="flex-1" />
          <span className="flex items-center gap-2 text-muted">
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索记忆…" className="w-40 bg-transparent text-sm text-ink outline-none placeholder:text-faint" />
          </span>
        </div>

        {deleted && (
          <div role="status" data-delete-notice className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl bg-hover/60 px-4 py-2.5 text-[13px] text-muted animate-fade">
            <span className="min-w-0 flex-1">
              已删除，之后不会再被调用。
              {deleted.blocked && "已加入“不再记住”名单：之后整理对话时，相同或很相近的内容不会再自动存入记忆库。"}
              {deleted.source?.hasSummary && `对话「${deleted.source.title}」的摘要里可能还有同样的内容，回答时仍会参考摘要。`}
            </span>
            {deleted.source?.hasSummary && (
              <Button variant="ghost" className="h-8" onClick={() => manageSummary(deleted.source!.conversationId)}>
                去管理这个对话的摘要
              </Button>
            )}
            <Button variant="quiet" onClick={() => setDeleted(null)}>
              知道了
            </Button>
          </div>
        )}

        <div className="-mx-3 mt-4">
          {blockedView && (
            <p className="px-3 pb-2 text-xs leading-relaxed text-faint">
              这里是删除时选了“不再自动记住”的内容。文字只留在本机，用来在整理对话时比对，拦住相同或很相近的事实再次被自动记住；它们不是记忆，不会被调用，也不会发送给模型。移出名单会同时抹去文字。
            </p>
          )}
          {items && shown.length === 0 && (
            <p className="px-3 py-6 text-sm text-faint">{blockedView ? "名单是空的。" : "没有记忆。可以在对话中点击回答下方的书签图标保存，或在上方直接添加。"}</p>
          )}
          {shown.map((m) => {
            const a = agentOf(m);
            if (blockedView)
              return (
                <div key={m.id} data-blocked-row className="flex items-start gap-3 rounded-2xl px-3 py-3 hover:bg-hover/60">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] leading-relaxed text-ink/70">{m.content}</div>
                    <div className="mt-1 text-xs text-faint">{m.scope === "workspace" ? "对所有助手生效" : `对 ${a?.name ?? "已删除的助手"} 生效`} · 不再自动记住</div>
                  </div>
                  <Button variant="quiet" onClick={() => unblock(m)}>
                    移出名单
                  </Button>
                </div>
              );
            return (
              <div key={m.id} className="group flex items-start gap-3 rounded-2xl px-3 py-3 hover:bg-hover/60">
                {m.scope === "workspace" ? (
                  <span className="mt-0.5 grid size-[22px] shrink-0 place-items-center rounded-full bg-sky-100 text-[10px] font-semibold text-sky-600">共</span>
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
                    {m.scope === "workspace" ? "共享" : (a?.name ?? "已删除的助手")} · {new Date(m.createdAt).toLocaleDateString()}
                    {m.origin === "auto" && <span className="ml-1.5 rounded-full bg-sky-50 px-1.5 py-px text-[10px] text-sky-700">自动记住</span>}
                    {m.pinned && " · 已固定"}
                  </div>
                  {armed === m.id && (
                    <div data-delete-confirm className="mt-2 rounded-xl bg-red-50 px-3 py-2.5 text-[12px] leading-relaxed text-red-900">
                      <div className="font-medium">删除这条记忆？</div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        <li>它会从记忆库移除，之后的回答不会再调用它（包括已选中但还没发送的）。</li>
                        <li>聊天原文不受影响。</li>
                        {m.source?.hasSummary && (
                          <li>
                            它来自对话「{m.source.title}」。那个对话的摘要是另外保存的，里面可能还有同样的内容，回答时仍会参考摘要；删除后可以去那个对话修改或清除摘要。
                          </li>
                        )}
                        <li>
                          之后的对话再次提到同一件事时，可能会重新自动记住。不想这样就选“删除并不再自动记住”：这段文字会留在本机的“不再记住”名单里用于比对（不会被调用，也不会发送给模型），可以随时移出名单。
                        </li>
                        <li>普通删除会把文字从数据库文件中抹去，无法恢复；此前创建的备份里仍有，不需要时可在“设置 → 数据与备份”删除旧备份。</li>
                      </ul>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button variant="danger" className="h-8 bg-white" onClick={() => remove(m)}>
                          确认删除
                        </Button>
                        <Button variant="danger" className="h-8 bg-white" onClick={() => remove(m, true)}>
                          删除并不再自动记住
                        </Button>
                        <Button variant="ghost" className="h-8" onClick={() => setArmed(null)}>
                          取消
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
                <span className="flex transition-opacity opacity-45 group-hover:opacity-100 focus-visible:opacity-100">
                  <IconButton
                    label={m.pinned ? "取消固定" : "固定"}
                    onClick={async () => {
                      await api(`/api/memories/${m.id}`, { method: "PATCH", body: { pinned: !m.pinned } });
                      await load();
                    }}
                  >
                    {m.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                  </IconButton>
                  <IconButton label="删除" className={cx("hover:text-red-600", armed === m.id && "text-red-600")} onClick={() => setArmed(armed === m.id ? null : m.id)}>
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
