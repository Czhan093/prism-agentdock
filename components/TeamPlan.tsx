"use client";
import { useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, ListChecks, Play, Plus, Trash2 } from "lucide-react";
import { matchingPrefix, MAX_GOAL, MAX_ROLE, MAX_STEPS, MAX_TASK, planProblem, planProgress, suggestSteps } from "@/core/team-plan";
import type { Conversation, PlanRequest, TeamStep } from "@/core/types";
import { useI18n } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { api } from "@/lib/api";
import { ContextInspector } from "./ContextInspector";
import { Avatar, Button, Field, IconButton, Modal, cx } from "./ui";

type Member = { id: string; name: string; color: string };

export function PlanEditor({ members, goal, setGoal, steps, setSteps }: {
  members: Member[]; goal: string; setGoal: (goal: string) => void;
  steps: TeamStep[]; setSteps: (steps: TeamStep[]) => void;
}) {
  const { t } = useI18n();
  const problem = planProblem(goal, steps, members.map(m => m.id));
  function change(i: number, patch: Partial<TeamStep>) {
    setSteps(steps.map((s, j) => i === j ? { ...s, ...patch } : s));
  }
  function move(i: number, by: number) {
    const next = steps.slice();
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setSteps(next);
  }
  const input = "w-full min-w-0 rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm outline-none focus:border-accent";
  return (
    <div className="space-y-4" data-plan-editor>
      <Field label={t("plan.goal")}>
        <textarea autoFocus={!goal} rows={2} maxLength={MAX_GOAL} className={input} placeholder={t("plan.example")}
          value={goal} onChange={e => setGoal(e.target.value)} />
      </Field>
      <p className="text-sm text-muted">{t("plan.hint")}</p>
      <ol className="space-y-2">
        {steps.map((s, i) => {
          const person = members.find(m => m.id === s.agentId);
          const label = t("plan.step", { n: i + 1, total: steps.length });
          return (
            <li key={i} aria-label={label} className="flex gap-2 rounded-2xl border border-line bg-canvas p-3">
              <span className="mt-1.5 grid size-6 shrink-0 place-items-center rounded-full bg-ink text-xs font-medium text-white">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex min-w-36 flex-1 items-center gap-1.5">
                    {person && <Avatar name={person.name} color={person.color} size={23} />}
                    <select aria-label={t("plan.who") + " · " + label} className={input} value={s.agentId} onChange={e => change(i, { agentId: e.target.value })}>
                      {!person && <option value={s.agentId}>—</option>}
                      {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>
                  <input aria-label={t("plan.role") + " · " + label} className={cx(input, "min-w-24 flex-1")} maxLength={MAX_ROLE}
                    placeholder={t("plan.role")} value={s.role} onChange={e => change(i, { role: e.target.value })} />
                  <div className="flex items-center">
                    <IconButton label={t("newTab.moveUp") + " · " + label} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={14} /></IconButton>
                    <IconButton label={t("newTab.moveDown") + " · " + label} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></IconButton>
                    <IconButton label={t("plan.remove") + " · " + label} disabled={steps.length <= 2} onClick={() => setSteps(steps.filter((_, j) => i !== j))}><Trash2 size={14} /></IconButton>
                  </div>
                </div>
                <textarea rows={2} className={cx(input, "mt-2 block")} aria-label={t("plan.task") + " · " + label}
                  placeholder={t("plan.task")} maxLength={MAX_TASK} value={s.task} onChange={e => change(i, { task: e.target.value })} />
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button disabled={steps.length >= MAX_STEPS} onClick={() => setSteps([...steps, {
          agentId: members[steps.length % members.length].id, role: "", task: "",
        }])}><Plus size={14} />{t("plan.add")}</Button>
        <span className="text-xs text-muted" aria-live="polite">{problem ? t(problem) : steps.length + " / " + MAX_STEPS}</span>
      </div>
    </div>
  );
}

export function PlanSummary({ conv, complete }: { conv: Conversation; complete: number }) {
  const { t } = useI18n();
  return (
    <ol className="divide-y divide-line rounded-2xl border border-line bg-white px-4" data-team-steps>
      {conv.teamPlan?.steps.map((s, i) => {
        const person = conv.participants.find(p => p.agentId === s.agentId)?.snapshot;
        return (
          <li key={s.key} className="flex items-start gap-3 py-3" aria-current={i === complete ? "step" : undefined}>
            <span className={cx("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
              i < complete ? "bg-emerald-50 text-emerald-700" : i === complete ? "bg-ink text-white" : "bg-hover text-muted")}>
              {i < complete ? <Check aria-label={t("logs.status.complete")} size={14} /> : i + 1}
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex flex-wrap items-center gap-2 font-medium">
                {person && <Avatar name={person.name} color={person.color} size={20} />}
                <span className="break-all">{person?.name}</span>
                <span className="rounded-md bg-hover px-2 py-0.5 text-xs break-words">{s.role}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-muted">{s.task}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function TeamPlanControls({ conv, busy, unsent, run }: {
  conv: Conversation; busy: boolean; unsent: boolean; run: (request: PlanRequest) => void;
}) {
  const { t } = useI18n();
  const messages = useStore(s => s.messages[conv.id]);
  const refresh = useStore(s => s.refresh);
  const plan = conv.teamPlan;
  const members = conv.participants.map(p => ({ id: p.agentId, name: p.snapshot.name, color: p.snapshot.color }));
  const ids = members.map(m => m.id);
  const [view, setView] = useState<"edit" | "review" | null>(null);
  const [goal, setGoal] = useState("");
  const [steps, setSteps] = useState<TeamStep[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [baseId, setBaseId] = useState<string | null>(null);
  const [clear, setClear] = useState(false);
  const done = plan ? planProgress(plan, messages ?? []) : 0;
  const next = plan?.steps[done];
  const person = members.find(m => m.id === next?.agentId);
  const retained = goal.trim() === conv.groupGoal ? matchingPrefix(plan, steps) : 0;
  const disabled = !messages || busy || saving || unsent;
  const openEditor = () => {
    setBaseId(plan?.id ?? null);
    setGoal(conv.groupGoal);
    setSteps(plan?.steps ?? suggestSteps(ids, t));
    setClear(false);
    setError("");
    setView("edit");
  };
  async function save(restart = false) {
    setSaving(true);
    try {
      await api("/api/conversations/" + conv.id, { method: "PATCH", body: { groupGoal: goal,
        planId: baseId, steps: clear ? null : steps, restart } });
      await refresh();
      setView(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  function start(scope: PlanRequest["scope"]) {
    if (!plan || disabled || !next) return;
    setView(null);
    run({ id: plan.id, from: done, scope });
  }
  const progress = plan && next ? t("plan.step", { n: done + 1, total: plan.steps.length }) : t("plan.done");
  const nextButton = next && <Button variant="primary" data-plan-next disabled={disabled} onClick={() => start("one")}>
    <Play size={13} />{done ? t("plan.next") : t("plan.start")}
  </Button>;
  return (
    <>
      {!plan ? <Button variant="primary" disabled={busy} onClick={openEditor}><ListChecks size={15} />{t("plan.create")}</Button> :
        <div data-plan-progress className="mb-2 rounded-2xl bg-white px-4 py-2.5 shadow-sm ring-1 ring-black/10">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setView("review")} className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer">
              <ListChecks size={19} className="shrink-0 text-accent" />
              <span className="min-w-0">
                <span className="block text-xs text-muted">{progress}</span>
                <span className="block truncate text-sm font-medium">{next ? person?.name + " · " + next.role : t("plan.review")}</span>
              </span>
              <ChevronRight className="shrink-0" size={14} />
            </button>
            {next && <Button variant="quiet" onClick={() => setView("review")}>{t("plan.review")}</Button>}
            {nextButton}
          </div>
          {unsent && next && <p className="mt-1 text-xs text-muted">{t("plan.unsent")}</p>}
        </div>}
      <Modal open={!!view} onClose={() => !saving && setView(null)} width="max-w-2xl">
        <h2 className="mb-4 flex items-center gap-2 pr-8 text-xl font-semibold"><ListChecks size={20} />{t("plan.title")}</h2>
        {view === "review" && plan ? <>
          <p className="mb-4 whitespace-pre-wrap break-words text-[15px] font-medium">{conv.groupGoal}</p>
          <PlanSummary conv={conv} complete={done} />
          <p className="mt-3 text-xs leading-relaxed text-muted">{unsent ? t("plan.unsent") : t("plan.notice")}</p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button className="mr-auto" disabled={busy} onClick={openEditor}>{t("common.edit")}</Button>
            {next && <ContextInspector id={conv.id} planId={plan.id} content="" memoryIds={[]} />}
            {plan.steps.length - done > 1 && <Button disabled={disabled} onClick={() => start("remaining")}>{t("plan.run", { n: plan.steps.length - done })}</Button>}
            {nextButton}
          </div>
        </> : <>
          {!clear && <PlanEditor members={members} goal={goal} setGoal={setGoal} steps={steps} setSteps={setSteps} />}
          {plan && <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={clear} onChange={e => setClear(e.target.checked)} />{t("plan.clear")}</label>}
          {!clear && retained < done && <p className="mt-2 text-sm text-amber-800">{t("plan.reset", { n: retained + 1 })}</p>}
          {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
          <div className="sticky -bottom-7 mt-4 flex flex-wrap justify-end gap-2 border-t border-line bg-white py-4">
            <Button disabled={saving} onClick={() => setView(null)}>{t("common.cancel")}</Button>
            {!clear && done > 0 && <Button disabled={saving || !!planProblem(goal, steps, ids)} onClick={() => void save(true)}>{t("plan.restart")}</Button>}
            <Button variant="primary" disabled={saving || (!clear && !!planProblem(goal, steps, ids))} onClick={() => void save()}>{clear ? t("common.save") : t("plan.save")}</Button>
          </div>
        </>}
      </Modal>
    </>
  );
}
