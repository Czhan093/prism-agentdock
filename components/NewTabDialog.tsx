"use client";
import { useEffect, useRef, useState } from "react";
import { MAX_GOAL, planProblem, suggestSteps } from "@/core/team-plan";
import type { TeamStep } from "@/core/types";
import { PlanEditor } from "./TeamPlan";
import { ArrowDown, ArrowUp, Bookmark, Check, Plus, Trash2, Users } from "lucide-react";
import type { Agent, Conversation, GroupTemplate } from "@/core/types";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { personaLengthError } from "@/core/personas";
import { AssistantFields, assistantDraftOf, saveAssistant, type AssistantDraft } from "./config";
import { Avatar, Button, Field, Input, Modal, Segmented, TextArea, cx } from "./ui";

export function AgentPicker({ value, onChange, onCreate }: { value: string; onChange: (id: string) => void; onCreate?: () => void }) {
  const agents = useStore((s) => s.agents);
  const { t } = useI18n();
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
          {t("newTab.newAssistant")}
        </button>
      )}
    </div>
  );
}

export function NewTabDialog({ open, onClose, initialMode = "direct" }: { open: boolean; onClose: () => void; initialMode?: "direct" | "group" }) {
  const { agents, models, groupTemplates, openTab, refresh, showToast } = useStore();
  const { t, defaultPersona } = useI18n();
  const [mode, setMode] = useState<"direct" | "group">("direct");
  const [aDraft, setADraft] = useState<AssistantDraft>(() => assistantDraftOf(null, models, defaultPersona.text));
  const [agentId, setAgentId] = useState("");
  const [groupAgentIds, setGroupAgentIds] = useState<string[]>([]);
  const [groupGoal, setGroupGoal] = useState("");
  const [steps, setSteps] = useState<TeamStep[] | null>(null);
  const [planning, setPlanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const wasOpen = useRef(false);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open && !wasOpen.current) {
      setSteps(null);
      setPlanning(false);
      setMode(initialMode);
      setTitle("");
      setGroupGoal("");
      setErr("");
      setCreating(false);
      setADraft(assistantDraftOf(null, models, defaultPersona.text));
      setAgentId((id) => (agents.some((a) => a.id === id) ? id : (agents[0]?.id ?? "")));
      setGroupAgentIds(agents.slice(0, 2).map((a) => a.id));
    }
    wasOpen.current = open;
  }, [open, initialMode, agents, models, defaultPersona.text]);

  function toggleGroupAgent(id: string) {
    setSteps(null);
    setGroupAgentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function moveGroupAgent(id: string, dir: -1 | 1) {
    setSteps(null);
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
      if (validIds.length < 2) throw new Error(t("newTab.templateTooFew"));
      if (tpl.steps) {
        setGroupAgentIds(validIds);
        setTitle(tpl.name);
        setGroupGoal(tpl.goal);
        setSteps(tpl.steps);
        setPlanning(true);
        return;
      }
      const c = await api<Conversation>("/api/conversations", {
        body: { kind: "group", agentIds: validIds, title: tpl.name, groupGoal: tpl.goal },
      });
      openTab(c);
      onClose();
      showToast(t("newTab.templateLaunched", { name: tpl.name }));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function removeTemplate(tpl: GroupTemplate) {
    await api(`/api/group-templates/${tpl.id}`, { method: "DELETE" });
    await refresh();
    showToast(t("newTab.templateDeleted", { name: tpl.name }));
  }

  async function create() {
    if (saving) return;
    setSaving(true);
    setErr("");
    try {
      if (mode === "group") {
        const c = await api<Conversation>("/api/conversations", { body: { kind: "group", agentIds: groupAgentIds, title, groupGoal, steps: planning ? steps : undefined } });
        openTab(c);
        onClose();
      } else {
        const c = await api<Conversation>("/api/conversations", { body: { kind: "direct", agentId, title } });
        openTab(c);
        onClose();
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally { setSaving(false); }
  }
  const agent = agents.find((a) => a.id === agentId);
  const canCreate = mode === "group" ? groupAgentIds.length >= 2 : !!agentId;

  return (
    <Modal open={open} onClose={onClose} width={planning || mode === "group" ? "max-w-2xl" : "max-w-lg"}>
      {planning && steps ? (
        <div className="animate-fade">
          <h3 className="mb-5 pr-8 text-xl font-semibold">{t("plan.title")}</h3>
          <PlanEditor members={groupAgentIds.map(id => agents.find(a => a.id === id)).filter((a): a is Agent => !!a)}
            goal={groupGoal} setGoal={setGroupGoal} steps={steps} setSteps={setSteps} />
          {err && <p role="alert" className="mt-3 text-sm text-red-700">{err}</p>}
          <div className="sticky -bottom-7 mt-5 flex justify-end gap-2 border-t border-line bg-white py-4">
            <Button disabled={saving} onClick={() => setPlanning(false)}>{t("common.back")}</Button>
            <Button variant="primary" disabled={saving || !!planProblem(groupGoal, steps, groupAgentIds)} onClick={create}>{t("plan.save")}</Button>
          </div>
        </div>
      ) : creating ? (
        <div className="animate-fade">
          <h3 className="mb-6 text-xl font-semibold tracking-tight">{t("newTab.newAssistant")}</h3>
          <AssistantFields value={aDraft} onChange={setADraft} />
          {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
          <div className="mt-8 flex justify-end gap-2">
            <Button onClick={() => setCreating(false)}>{t("common.back")}</Button>
            <Button
              variant="primary"
              disabled={!aDraft.name.trim() || !aDraft.modelConfigId || !!personaLengthError(aDraft.persona.text)}
              onClick={async () => {
                try {
                  const a: Agent = await saveAssistant(aDraft, null);
                  await refresh();
                  setAgentId(a.id);
                  setSteps(null);
                  setGroupAgentIds((prev) => (prev.includes(a.id) ? prev : [...prev, a.id]));
                  setCreating(false);
                  setErr("");
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              {t("newTab.createAndSelect")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="animate-fade">
          <div className="flex flex-wrap items-center justify-between gap-3 pr-9">
            <h3 className="text-xl font-semibold tracking-tight">{mode === "group" ? t("newTab.newGroupTitle") : t("newTab.newChatTitle")}</h3>
            <Segmented
              value={mode}
              onChange={(v) => {
                setMode(v);
                setErr("");
              }}
              options={[
                { value: "direct", label: t("newTab.modeDirect") },
                { value: "group", label: t("newTab.modeGroup") },
              ]}
            />
          </div>
          <p className="mt-1.5 text-sm text-muted">
            {mode === "group" ? t("newTab.groupSubtitle") : t("newTab.directSubtitle")}
          </p>
          <div className="mt-6 space-y-6">
            {mode === "group" && groupTemplates.length > 0 && (
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-muted">
                  <Bookmark size={13} /> {t("newTab.savedTemplates")}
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
                          {t("newTab.launchGroup")}
                        </Button>
                        <button
                          type="button"
                          aria-label={t("newTab.deleteTemplate")}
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
            <Field label={t("config.name")}>
              <Input
                autoFocus
                placeholder={mode === "group" ? t("newTab.titlePlaceholderGroup") : agent ? t("onboarding.chatWithTitle", { name: agent.name }) : t("newTab.titlePlaceholderDefault")}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && mode === "direct" && canCreate && create()}
              />
            </Field>
            {mode === "group" ? (
              <>
                <Field label={t("newTab.groupGoalLabel")}>
                  <TextArea
                    className="min-h-20 text-[13px]"
                    placeholder={t("plan.example")}
                    maxLength={MAX_GOAL}
                    value={groupGoal}
                    onChange={(e) => setGroupGoal(e.target.value)}
                  />
                </Field>
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-muted">{t("newTab.pickMembersLabel")}</span>
                    <span className="text-xs text-faint">{t("newTab.selectedCount", { count: groupAgentIds.length })}</span>
                  </div>
                  <div className="-mx-2 max-h-64 space-y-0.5 overflow-y-auto">
                    {agents.map((a) => {
                      const orderIdx = groupAgentIds.indexOf(a.id);
                      const picked = orderIdx >= 0;
                      return (
                        <div
                          key={a.id}
                          className={cx("flex items-center gap-2 rounded-2xl px-2 py-2", picked ? "bg-hover" : "hover:bg-hover/60")}
                        >
                          <button type="button" aria-pressed={picked} onClick={() => toggleGroupAgent(a.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer">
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
                                aria-label={t("newTab.moveUp")}
                                disabled={orderIdx === 0}
                                onClick={() => moveGroupAgent(a.id, -1)}
                                className="rounded-lg p-1 text-muted hover:bg-white hover:text-ink disabled:opacity-25 cursor-pointer"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                aria-label={t("newTab.moveDown")}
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
                      {t("newTab.newAssistant")}
                    </button>
                  </div>
                  {agents.length < 2 && <p className="mt-2 text-xs text-amber-600">{t("newTab.needMoreAssistants", { count: agents.length })}</p>}
                </div>
              </>
            ) : (
              <div>
                <div className="mb-2 text-[13px] font-medium text-muted">{t("newTab.chooseAssistant")}</div>
                <AgentPicker value={agentId} onChange={setAgentId} onCreate={() => setCreating(true)} />
              </div>
            )}
          </div>
          {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
          <div className="sticky -bottom-7 mt-5 flex flex-wrap justify-end gap-2 bg-white py-4">
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            {mode === "group" ? <>
              <Button disabled={!canCreate || saving} onClick={create}>{t("plan.chat")}</Button>
              <Button variant="primary" disabled={!canCreate || saving} onClick={() => {
                setErr(""); setSteps(steps ?? suggestSteps(groupAgentIds, t)); setPlanning(true);
              }}><Users size={14} />{t("plan.create")}</Button>
            </> : <Button variant="primary" disabled={!canCreate || saving} onClick={create}>{t("newTab.open")}</Button>}
          </div>
        </div>
      )}
    </Modal>
  );
}
