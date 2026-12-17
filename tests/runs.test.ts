import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let repo: typeof import("@/server/repo");
let runs: typeof import("@/server/runs");

beforeAll(async () => {
  process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-runs-"));
  repo = await import("@/server/repo");
  runs = await import("@/server/runs");
});
afterEach(() => vi.unstubAllGlobals());

function conv() {
  const p = repo.createProvider({ kind: "openai-compatible", name: "c", baseUrl: "http://127.0.0.1:9/v1" });
  const a = repo.saveAgent(null, { name: "A", persona: "", personaId: null, modelConfigId: null, providerId: p.id, model: "m", temperature: null, color: "#111111" });
  return repo.createConversation(a.id, "t");
}
function body(lines: string[]) {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({ start(c) { lines.forEach((l) => c.enqueue(enc.encode(l))); c.close(); } }), { status: 200 });
}
async function finish(r: ReturnType<typeof runs.startRun>) {
  return new Promise<import("@/core/types").Message>((res) => r.subscribe((e) => e.type === "done" && res(e.message)));
}
const chunk = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;

describe("Run 终态 (R6)", () => {
  it("无终态 EOF：消息标为 interrupted 并保留部分输出", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => body([chunk("半句")])));
    const c = conv();
    const m = await finish(runs.startRun({ conversationId: c.id, content: "hi", clientRequestId: "r1", memoryIds: [] }));
    expect(m.status).toBe("interrupted");
    expect(m.content).toBe("半句");
    expect(repo.hasActiveRun(c.id)).toBe(false);
  });
  it("正常结束为 complete", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => body([chunk("好"), "data: [DONE]\n\n"])));
    const c = conv();
    const m = await finish(runs.startRun({ conversationId: c.id, content: "hi", clientRequestId: "r1", memoryIds: [] }));
    expect(m.status).toBe("complete");
  });
  it("R3：必需资料超预算时发送前拒绝，不写入用户消息", () => {
    const c = conv();
    repo.setSetting("locale", "zh-CN");
    const src = conv();
    repo.deliverHandoff({ idempotencyKey: "big", sourceConversationId: src.id, targetConversationId: c.id, sourceMessageIds: [], task: "", content: "研".repeat(16000) });
    expect(() => runs.startRun({ conversationId: c.id, content: "继续", clientRequestId: "r9", memoryIds: [] })).toThrow(/超过输入预算/);
    expect(repo.listMessages(c.id).filter((m) => m.role === "user")).toHaveLength(0);
  });
});
