import type { Conversation, Message, TeamPlan, TeamStep } from "./types";
import type { MessageKey } from "./i18n";

export const MAX_STEPS = 12;
export const MAX_GOAL = 2000;
export const MAX_ROLE = 48;
export const MAX_TASK = 600;

export function suggestSteps(ids: string[], t: (key: MessageKey) => string): TeamStep[] {
  if (ids.length < 2) return [];
  const [lead, maker, reviewer = lead, ...others] = ids;
  return [
    { agentId: lead, role: t("plan.lead"), task: t("plan.brief") },
    ...others.slice(0, MAX_STEPS - 4).map(agentId => ({ agentId, role: t("plan.advisor"), task: t("plan.ideas") })),
    { agentId: maker, role: t("plan.maker"), task: t("plan.draft") },
    { agentId: reviewer, role: t("plan.reviewer"), task: t("plan.check") },
    { agentId: maker, role: t("plan.maker"), task: t("plan.finish") },
  ];
}

export function planProblem(goal: string, steps: TeamStep[], ids: string[]): MessageKey | undefined {
  if (!goal?.trim() || goal.length > MAX_GOAL) return "plan.needGoal";
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > MAX_STEPS) return "plan.needSteps";
  for (const s of steps) {
    if (!s || !ids.includes(s.agentId)) return "plan.missing";
    if (typeof s.role !== "string" || !s.role.trim() || s.role.length > MAX_ROLE ||
        typeof s.task !== "string" || !s.task.trim() || s.task.length > MAX_TASK) return "plan.needTask";
  }
  if (new Set(steps.map(s => s.agentId)).size < 2) return "plan.needPeople";
}

// Only a matching, completed reply advances the plan. A failed attempt can be retried.
export function planProgress(plan: TeamPlan, messages: Message[]) {
  const done = new Set(messages.filter(m => m.role === "assistant" && m.status === "complete" && m.content.trim())
    .map(m => m.meta.planStep?.key));
  const next = plan.steps.findIndex(s => !done.has(s.key));
  return next === -1 ? plan.steps.length : next;
}

export function matchingPrefix(plan: TeamPlan | undefined, steps: TeamStep[]) {
  let i = 0;
  while (plan && i < steps.length && i < plan.steps.length) {
    const old = plan.steps[i], step = steps[i];
    if (old.agentId !== step.agentId || old.role !== step.role.trim() || old.task !== step.task.trim()) break;
    i++;
  }
  return i;
}

export function stepBrief(conv: Conversation, index: number, english: boolean) {
  const steps = conv.teamPlan!.steps;
  const current = steps[index];
  const order = steps.map((s, i) => {
    const name = conv.participants.find(p => p.agentId === s.agentId)!.snapshot.name;
    return (i + 1) + ". " + name + " (" + s.role + ") — " + s.task;
  }).join("\n");
  return english
    ? `Team plan\n${order}\n\nDo only step ${index + 1} of ${steps.length} as ${current.role}. Keep your own voice. Use the work already shared in this chat. Provide the actual result for this step. Distinguish checks performed from suggestions. Do not claim to have used tools you did not use.`
    : `团队计划\n${order}\n\n你是本步的${current.role}。只完成第 ${index + 1} 步（共 ${steps.length} 步），保持自己的风格，结合群里已有的成果，直接给出本步的产出。区分已验证的内容和建议。没有执行过的测试或工具操作不能说已完成。`;
}
