import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { en } from "@/core/i18n";
import { planProgress, suggestSteps, planProblem } from "@/core/team-plan";
import type { Conversation, PlanRequest, Message } from "@/core/types";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-plan-"));
let repo: typeof import("@/server/repo");
let runs: typeof import("@/server/runs");
let providers: typeof import("@/server/providers");
beforeAll(async () => {
  process.env.AW_DATA_DIR = dir;
  repo = await import("@/server/repo");
  providers = await import("@/server/providers");
  runs = await import("@/server/runs");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
afterAll(async () => { (await import("@/server/db")).closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

function team(n = 2) {
  const p = repo.createProvider({ kind: "mock", name: "Offline", baseUrl: "mock://local" });
  const agentIds = Array.from({ length: n }, (_, i) => repo.saveAgent(null, {
    name: "A" + i, persona: "Voice " + i, personaId: null, providerId: p.id, modelConfigId: null,
    model: "mock-1", temperature: null, color: "#111111",
  }).id);
  const steps = suggestSteps(agentIds, k => en[k]);
  return repo.createGroupConversation({ title: "Team", agentIds, groupGoal: "Write a guide", steps });
}
const answer = { source: "estimated" as const, inputTokens: 11, outputTokens: 9, cachedInputTokens: null };
function fake() {
  let i = 0;
  return vi.spyOn(providers, "streamChat").mockImplementation(async r => {
    r.onText("Result " + ++i);
    return answer;
  });
}
function run(g: Conversation, from: number, scope: PlanRequest["scope"] = "one") {
  const relay = runs.startGroupRelay({ conversationId: g.id, clientRequestId: crypto.randomUUID(),
    speakerAgentIds: [], plan: { id: g.teamPlan!.id, from, scope } });
  return new Promise<number>(resolve => relay.subscribe(e => { if (e.type === "relay_done") resolve(e.completed); }));
}
it("suggests two-person and larger teams, rejects invalid owners, empty jobs and oversized plans", () => {
  const ids = ["lead", "maker", "review", "research"];
  const make = (n: number) => suggestSteps(ids.slice(0, n), k => en[k]);
  expect(make(2).map(s => s.agentId)).toEqual(["lead", "maker", "lead", "maker"]);
  expect(make(4).map(s => s.agentId)).toEqual(["lead", "research", "maker", "review", "maker"]);
  expect(planProblem("x", make(3), ids.slice(0,2))).toBe("plan.missing");
  expect(planProblem("x", make(2).map(s => ({ ...s, task: " " })), ids)).toBe("plan.needTask");
  expect(planProblem("x", make(2).map(s => ({ ...s, agentId: "lead" })), ids)).toBe("plan.needPeople");
  expect(planProblem("x", Array(13).fill(make(2)[0]), ids)).toBe("plan.needSteps");
});
it("saves without calling a model, runs only assigned steps, passes prior results and preserves personalities", async () => {
  const spy = fake();
  const g = team(3);
  const plan = g.teamPlan!;
  expect(spy).not.toHaveBeenCalled();
  expect(await run(g, 0)).toBe(1);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(() => run(g, 0)).toThrow();
  expect(await run(repo.getConversation(g.id)!, 1, "remaining")).toBe(3);
  expect(spy).toHaveBeenCalledTimes(4);
  const msgs = repo.listMessages(g.id);
  expect(msgs.map(m => m.meta.speaker?.name)).toEqual(["A0", "A1", "A2", "A1"]);
  expect(planProgress(plan, msgs)).toBe(4);
  expect(() => run(g, 4)).toThrow();
  for (const [i, [r]] of spy.mock.calls.entries()) {
    const text = r.turns.map(t => t.content).join(" ");
    expect(r.system).toContain("Voice " + [0,1,2,1][i]);
    expect(r.system).toContain("Write a guide");
    expect(text).toContain("Do only step " + (i + 1));
    expect(text).toContain(plan.steps[i].task);
    if (i) expect(text).toContain("Result " + i);
  }
  expect(repo.getAgent(g.participants[0].agentId)?.persona).toBe("Voice 0");
});
it("resumes after failure, keeps finished steps when future work changes and protects active plans", async () => {
  const spy = fake();
  const g = team();
  const plan = g.teamPlan!;
  const pending = run(g, 0);
  expect(() => repo.updateConversation(g.id, { planId: plan.id, steps: null })).toThrow();
  await pending;
  spy.mockImplementationOnce(async () => { throw new Error("offline"); });
  expect(await run(g, 1, "remaining")).toBe(0);
  expect(planProgress(plan, repo.listMessages(g.id))).toBe(1);
  const steps = plan.steps.map((s, i) => i === 1 ? { ...s, task: "Make a diagram" } : s);
  const updated = repo.updateConversation(g.id, { planId: plan.id, steps });
  expect(() => run(g, 1)).toThrow();
  expect(() => repo.updateConversation(g.id, { planId: plan.id, steps: null })).toThrow();
  expect(planProgress(updated.teamPlan!, repo.listMessages(g.id))).toBe(1);
  expect(await run(updated, 1)).toBe(1);
  const reset = repo.updateConversation(g.id, { planId: updated.teamPlan!.id, steps, restart: true });
  expect(planProgress(reset.teamPlan!, repo.listMessages(g.id))).toBe(0);
  expect(repo.listMessages(g.id)).toHaveLength(3);
});
it("rejects removing assigned members, reuses plans in templates, and supports returning to ordinary chat", () => {
  const g = team(3);
  const agentIds = g.participants.map(p => p.agentId);
  const steps = g.teamPlan!.steps;
  expect(() => repo.updateConversation(g.id, { participantAgentIds: agentIds.slice(0,2) })).toThrow();
  const tpl = repo.saveGroupTemplate(null, { name: "Writers", agentIds, goal: g.groupGoal, steps });
  const copy = repo.createGroupConversation({ agentIds, steps: tpl.steps, groupGoal: tpl.goal });
  expect(copy.teamPlan!.steps[0].task).toBe(steps[0].task);
  expect(copy.teamPlan!.steps[0].key).not.toBe(steps[0].key);
  expect(repo.updateConversation(g.id, { planId: g.teamPlan!.id, steps: null }).teamPlan).toBeUndefined();
});
it("does not silently drop work when the next step cannot fit, and honors exclusions", async () => {
  const spy = fake();
  const g = team();
  spy.mockImplementationOnce(async r => { r.onText("Prior work ".repeat(2000)); return answer; });
  await run(g, 0);
  vi.stubEnv("AW_INPUT_BUDGET", "1500");
  expect(await run(g, 1)).toBe(0);
  expect(spy).toHaveBeenCalledTimes(1);
  const first: Message = repo.listMessages(g.id)[0];
  repo.updateMessage(first.id, { meta: { ...first.meta, excluded: true } });
  expect(await run(g, 1)).toBe(1);
  expect(JSON.stringify(spy.mock.calls[1][0].turns)).not.toContain("Prior work");
});
