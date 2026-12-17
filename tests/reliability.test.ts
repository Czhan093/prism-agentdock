import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Message } from "@/core/types";
import { settleUsage } from "@/core/usage";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-reliability-"));
let repo: typeof import("@/server/repo");
let runs: typeof import("@/server/runs");
let providers: typeof import("@/server/providers");

beforeAll(async () => {
  process.env.AW_DATA_DIR = path.join(dir, "isolated");
  repo = await import("@/server/repo");
  runs = await import("@/server/runs");
  providers = await import("@/server/providers");
  const files = path.join(dir, "files");
  fs.mkdirSync(files);
  fs.writeFileSync(path.join(files, "short.md"), "sample");
  fs.writeFileSync(path.join(files, "long.md"), "例".repeat(2800));
  repo.setToolsSettings({ enabledBuiltins: ["builtin:read_files"], allowedDirs: [files] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  (await import("@/server/db")).closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

function conversation() {
  const p = repo.createProvider({ kind: "mock", name: "Test", baseUrl: "mock://local" });
  const a = repo.saveAgent(null, {
    name: "Test", persona: "", personaId: null, modelConfigId: null, providerId: p.id,
    model: "mock-1", temperature: null, color: "#111111",
    tools: { enabled: true, allowedIds: ["builtin:read_files"] },
  });
  return repo.createConversation(a.id, "Test");
}

function post(body: unknown) {
  return new Request("http://127.0.0.1/api/test", {
    method: "POST", headers: { host: "127.0.0.1", "x-aw-client": "1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function withTool(mode: "large" | "failure" | "mixed") {
  vi.stubEnv("AW_INPUT_BUDGET", "1000");
  const conv = conversation();
  const spy = vi.spyOn(providers, "streamChat").mockImplementationOnce(async r => {
    r.onToolCall?.({ id: "call1", name: "read_local_files", arguments: JSON.stringify({
      action: "read", path: path.join(dir, "files", mode === "large" ? "long.md" : "short.md"),
    }) });
    return mode === "mixed"
      ? { inputTokens: null, outputTokens: null, cachedInputTokens: null, source: "unknown" }
      : { inputTokens: 751, outputTokens: 37, cachedInputTokens: 11, source: "actual" };
  }).mockImplementation(async r => {
    if (mode === "failure") throw new Error("test interruption");
    r.onText("ok");
    return { inputTokens: 800, outputTokens: 4, cachedInputTokens: null, source: "actual" };
  });
  const run = runs.startRun({ conversationId: conv.id, content: "read file", clientRequestId: mode, memoryIds: [] });
  const msg = await new Promise<Message>(resolve => run.subscribe(e => {
    if (e.type === "done") resolve(e.message);
  }));
  expect(msg.meta.toolCalls?.[0].ok).toBe(true);
  return { msg, spy };
}

it("blocks an oversized follow-up before calling the provider, keeping the full local result", async () => {
  const { msg, spy } = await withTool("large");
  expect(spy).toHaveBeenCalledTimes(1);
  expect(msg.status).toBe("error");
  expect(msg.meta.error).toContain("1000");
  expect(msg.meta.toolCalls?.[0].result).toContain("例".repeat(2800));
  expect(msg.meta.usage).toMatchObject({ source: "actual", inputTokens: 751, outputTokens: 37 });
});

it("retains the known subtotal on failure and flags incomplete usage", async () => {
  const { msg, spy } = await withTool("failure");
  expect(spy).toHaveBeenCalledTimes(2);
  expect(msg.status).toBe("error");
  expect(msg.meta.usage).toEqual({ inputTokens: 751, outputTokens: 37, cachedInputTokens: 11, source: "unknown" });
  expect(msg.meta.requests?.[0].usage?.source).toBe("actual");
  expect(msg.meta.requests?.[1].tools).toEqual(["read_local_files"]);
});

it("includes estimates for unreported rounds and never labels them actual", async () => {
  const { msg } = await withTool("mixed");
  expect(msg.status).toBe("complete");
  expect(msg.meta.usage?.source).toBe("estimated");
  expect(msg.meta.usage?.inputTokens).toBeGreaterThan(800);
  expect(msg.meta.usage?.outputTokens).toBeGreaterThan(4);
  expect(settleUsage({ source: "actual", inputTokens: 30, outputTokens: null, cachedInputTokens: null },
    { completed: true, estimatedInput: 21, text: "ok" }).source).toBe("estimated");
});

it("previews the exact first request locally and omits excluded history", async () => {
  const c = conversation();
  const { POST } = await import("@/app/api/conversations/[id]/context/route");
  repo.insertMessage({ conversationId: c.id, role: "user", status: "complete", runId: null, content: "omitted", meta: { excluded: true } });
  const spy = vi.spyOn(providers, "streamChat").mockImplementation(async r => {
    r.onText("ok");
    return { inputTokens: 80, outputTokens: 4, cachedInputTokens: null, source: "actual" };
  });
  const res = await POST(post({ content: "test" }), { params: Promise.resolve({ id: c.id }) });
  expect(res.status).toBe(200);
  const view = await res.json();
  expect(view.turns).toEqual([{ role: "user", content: "test" }]);
  expect(spy).not.toHaveBeenCalled();
  expect(repo.listMessages(c.id)).toHaveLength(1);
  const run = runs.startRun({ conversationId: c.id, content: "test", memoryIds: [], clientRequestId: "preview" });
  await new Promise<void>(resolve => run.subscribe(e => { if (e.type === "done") resolve(); }));
  expect(spy.mock.calls[0][0]).toMatchObject({ turns: view.turns, system: view.system, tools: view.tools });
  expect(run.first).toMatchObject({ estimatedInputTokens: view.estimated });
});

it("rejects oversized handoffs before summarizing or delivering and keeps the last decision when it fits", async () => {
  const c = conversation();
  const target = conversation();
  const summary = await import("@/app/api/handoffs/summarize/route");
  const delivery = await import("@/app/api/handoffs/route");
  const spy = vi.spyOn(providers, "streamChat").mockImplementation(async r => {
    r.onText("ok");
    return { inputTokens: 100, outputTokens: 4, cachedInputTokens: null, source: "actual" };
  });
  const access = await import("@/server/memory-chain");
  const provider = repo.getProvider(c.snapshot.providerId)!;
  vi.spyOn(access, "resolveUtilityAccess").mockReturnValue({ provider: { ...provider, kind: "openai-compatible" }, apiKey: null, model: "test" });
  const body = { sourceConversationId: c.id, content: "a".repeat(48001) + "FINAL_DECISION" };
  expect((await summary.POST(post(body))).status).toBe(400);
  expect(spy).not.toHaveBeenCalled();
  vi.stubEnv("AW_INPUT_BUDGET", "16000");
  expect((await summary.POST(post(body))).status).toBe(200);
  expect(spy.mock.calls[0][0].turns[0].content).toContain("FINAL_DECISION");
  expect(spy.mock.calls[0][0].system).toContain("English");
  for (const invalid of [{ content: "a".repeat(60001) }, { task: "b".repeat(501) }]) {
    expect((await delivery.POST(post({ ...body, ...invalid, idempotencyKey: "limit", sourceMessageIds: [], targetConversationId: target.id }))).status).toBe(400);
  }
  expect(repo.listMessages(target.id)).toHaveLength(0);
});
