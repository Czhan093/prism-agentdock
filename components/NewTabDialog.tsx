"use client";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Bookmark, Check, Plus, Trash2, Users } from "lucide-react";
import type { Agent, Conversation, GroupTemplate } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { personaLengthError, DEFAULT_PERSONA_KEY } from "@/core/personas";
import { AssistantFields, assistantDraftOf, saveAssistant, type AssistantDraft } from "./config";
import { Avatar, Button, Field, Input, Modal, Segmented, TextArea, cx } from "./ui";

export function AgentPicker({ value, onChange, onCreate }: { value: string; onChange: (id: string) => void; onCreate?: () => void }) {
  const agents = useStore((s) => s.agents);
  return (
    <div className="-mx-2 space-y-0.5">
      {agents.map((a) => (
        <button
          key={a.id}
          type="button"
          onClick={() => onChange(a.id)}
          className={cx("press flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left cursor-pointer", value === a.id ? "bg-hover" : "hover:bg-hover/60")}
        >
          <Avatar name={a.name} color={a.color} size={30} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{a.name}</span>
            <span className="block truncate text-xs text-muted">{(a.persona || a.role || "").split("\n")[0] || a.model}</span>
          </span>
          <Check size={15} className={cx("mr-2 transition-all duration-200", value === a.id ? "opacity-100 scale-100" : "opacity-0 scale-50")} />
        </button>
      ))}
      {onCreate && (
        <button type="button" onClick={onCreate} className="press flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left text-sm text-muted hover:bg-hover/60 hover:text-ink cursor-pointer">
          <span className="grid size-[30px] place-items-center rounded-full border border-dashed border-faint">
            <Plus size={14} />
          </span>
          新建助手
        </button>
      )}
    </div>
  );
}

export function NewTabDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { agents, models, personaTemplates, groupTemplates, openTab, refresh, showToast } = useStore();
  const [mode, setMode] = useState<"direct" | "group">("direct");
  const [aDraft, setADraft] = useState<AssistantDraft>(() => assistantDraftOf(null, models, personaTemplates.find((t) => t.key === DEFAULT_PERSONA_KEY)?.text));
  const [agentId, setAgentId] = useState("");
  const [groupAgentIds, setGroupAgentIds] = useState<string[]>([]);
  const [groupGoal, setGroupGoal] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) {
      setMode("direct");
      setTitle("");
      setGroupGoal("");
      setErr("");
      setCreating(false);
      setAgentId((id) => (agents.some((a) => a.id === id) ? id : (agents[0]?.id ?? "")));
      setGroupAgentIds(agents.slice(0, 2).map((a) => a.id));
    }
  }, [open, agents]);

  function toggleGroupAgent(id: string) {
    setGroupAgentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function moveGroupAgent(id: string, dir: -1 | 1) {
    setGroupAgentIds((prev) => {
      const i = prev.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  async function launchTemplate(tpl: GroupTemplate) {
    setErr("");
    try {
      const validIds = tpl.agentIds.filter((id) => agents.some((a) => a.id === id));
      if (validIds.length < 2) throw new Error("该模板里的有效助手不足 2 位，请重新选择成员");
      const c = await api<Conversation>("/api/conversations", {
        body: { kind: "group", agentIds: validIds, title: tpl.name, groupGoal: tpl.goal },
      });
      openTab(c);
      onClose();
      showToast(`已按小组模板「${tpl.name}」拉起群聊`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function removeTemplate(tpl: GroupTemplate) {
    await api(`/api/group-templates/${tpl.id}`, { method: "DELETE" });
    await refresh();
    showToast(`已删除小组模板「${tpl.name}」`);
  }

  async function create() {
    setErr("");
    try {
      if (mode === "group") {
        const c = await api<Conversation>("/api/conversations", { body: { kind: "group", agentIds: groupAgentIds, title, groupGoal } });
        openTab(c);
        onClose();
      } else {
        const c = await api<Conversation>("/api/conversations", { body: { kind: "direct", agentId, title } });
        openTab(c);
        onClose();
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const agent = agents.find((a) => a.id === agentId);
  const canCreate = mode === "group" ? groupAgentIds.length >= 2 : !!agentId;

  return (
    <Modal open={open} onClose={onClose}>
      {creating ? (
        <div className="animate-fade">
          <h3 className="mb-6 text-xl font-semibold tracking-tight">新建助手</h3>
          <AssistantFields value={aDraft} onChange={setADraft} />
          {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
          <div className="mt-8 flex justify-end gap-2">
            <Button onClick={() => setCreating(false)}>返回</Button>
            <Button
              variant="primary"
              disabled={!aDraft.name.trim() || !aDraft.modelConfigId || !!personaLengthError(aDraft.persona.text)}
              onClick={async () => {
                try {
                  const a: Agent = await saveAssistant(aDraft, null);
                  await refresh();
                  setAgentId(a.id);
                  setGroupAgentIds((prev) => (prev.includes(a.id) ? prev : [...prev, a.id]));
                  setCreating(false);
                  setErr("");
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              创建并选择
            </Button>
          </div>
        </div>
      ) : (
        <div className="animate-fade">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-xl font-semibold tracking-tight">{mode === "group" ? "新建协作群聊" : "新建对话"}</h3>
            <Segmented
              value={mode}
              onChange={(v) => {
                setMode(v);
                setErr("");
              }}
              options={[
                { value: "direct", label: "单人对话" },
                { value: "group", label: "协作群聊" },
              ]}
            />
          </div>
          <p className="mt-1.5 text-sm text-muted">
            {mode === "group"
              ? "把多位不同性格的助手拉进同一个群，在你的指导和监督下互相讨论、推进工作。"
              : "每个对话独立保存历史，会以 Tab 的形式打开在顶部。"}
          </p>
          <div className="mt-6 space-y-6">
            {mode === "group" && groupTemplates.length > 0 && (
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-muted">
                  <Bookmark size={13} /> 常用协作小组模板（一键拉起）
                </div>
                <div className="space-y-1.5">
                  {groupTemplates.map((tpl) => {
                    const members = tpl.agentIds.map((id) => agents.find((a) => a.id === id)).filter((a): a is Agent => !!a);
                    return (
                      <div key={tpl.id} className="flex items-center gap-3 rounded-2xl bg-hover/60 px-3 py-2.5">
                        <div className="flex shrink-0 items-center -space-x-1.5">
                          {members.slice(0, 4).map((m) => (
                            <span key={m.id} className="rounded-full ring-2 ring-white">
                              <Avatar name={m.name} color={m.color} size={24} />
                            </span>
                          ))}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{tpl.name}</div>
                          <div className="truncate text-xs text-muted">
                            {members.map((m) => m.name).join(" → ")}
                            {tpl.goal ? ` · ${tpl.goal}` : ""}
                          </div>
                        </div>
                        <Button variant="primary" className="h-7 shrink-0 px-3 text-xs" disabled={members.length < 2} onClick={() => void launchTemplate(tpl)}>
                          一键开群
                        </Button>
                        <button
                          type="button"
                          aria-label="删除模板"
                          onClick={() => void removeTemplate(tpl)}
                          className="text-faint hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <Field label="名称">
              <Input
                autoFocus
                placeholder={mode === "group" ? "例如：产品方案协作群" : agent ? `和 ${agent.name} 的对话` : "Tab 名称"}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && canCreate && create()}
              />
            </Field>
            {mode === "group" ? (
              <>
                <Field label="协作目标与工作方式（可选）" hint="告诉群里的助手大家要一起完成什么、如何分工配合。进入群聊后随时可修改。">
                  <TextArea
                    className="min-h-20 text-[13px]"
                    placeholder="例如：先由研究员梳理要点，再由设计师提出方案，最后由评审员挑刺并收敛结论；每人发言简明聚焦。"
                    value={groupGoal}
                    onChange={(e) => setGroupGoal(e.target.value)}
                  />
                </Field>
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-muted">选择参与助手（至少 2 位，数字为按序讨论时的发言顺序）</span>
                    <span className="text-xs text-faint">已选 {groupAgentIds.length} 位</span>
                  </div>
                  <div className="-mx-2 max-h-56 space-y-0.5 overflow-y-auto">
                    {agents.map((a) => {
                      const orderIdx = groupAgentIds.indexOf(a.id);
                      const picked = orderIdx >= 0;
                      return (
                        <div
                          key={a.id}
                          className={cx("flex items-center gap-2 rounded-2xl px-2 py-2", picked ? "bg-hover" : "hover:bg-hover/60")}
                        >
                          <button type="button" onClick={() => toggleGroupAgent(a.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer">
                            <span
                              className={cx(
                                "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold transition-all",
                                picked ? "bg-ink text-white" : "ring-1 ring-faint text-transparent"
                              )}
                            >
                              {picked ? orderIdx + 1 : "·"}
                            </span>
                            <Avatar name={a.name} color={a.color} size={28} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium">{a.name}</span>
                              <span className="block truncate text-xs text-muted">{(a.persona || a.role || "").split("\n")[0] || a.model}</span>
                            </span>
                          </button>
                          {picked && (
                            <span className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                aria-label="上移发言顺序"
                                disabled={orderIdx === 0}
                                onClick={() => moveGroupAgent(a.id, -1)}
                                className="rounded-lg p-1 text-muted hover:bg-white hover:text-ink disabled:opacity-25 cursor-pointer"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                aria-label="下移发言顺序"
                                disabled={orderIdx === groupAgentIds.length - 1}
                                onClick={() => moveGroupAgent(a.id, 1)}
                                className="rounded-lg p-1 text-muted hover:bg-white hover:text-ink disabled:opacity-25 cursor-pointer"
                              >
                                <ArrowDown size={13} />
                              </button>
                            </span>
                          )}
                        </div>
                      );
                    })}
                    <button type="button" onClick={() => setCreating(true)} className="press flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left text-sm text-muted hover:bg-hover/60 hover:text-ink cursor-pointer">
                      <span className="grid size-[28px] place-items-center rounded-full border border-dashed border-faint">
                        <Plus size={14} />
                      </span>
                      新建助手
                    </button>
                  </div>
                  {agents.length < 2 && <p className="mt-2 text-xs text-amber-600">目前只有 {agents.length} 位助手，点击上方“新建助手”再创建一位即可开启群聊。</p>}
                </div>
              </>
            ) : (
              <div>
                <div className="mb-2 text-[13px] font-medium text-muted">选择助手</div>
                <AgentPicker value={agentId} onChange={setAgentId} onCreate={() => setCreating(true)} />
              </div>
            )}
          </div>
          {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
          <div className="mt-8 flex justify-end gap-2">
            <Button onClick={onClose}>取消</Button>
            <Button variant="primary" disabled={!canCreate} onClick={create}>
              {mode === "group" ? <><Users size={14} /> 创建群聊</> : "打开"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
