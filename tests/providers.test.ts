import { afterEach, describe, expect, it, vi } from "vitest";
import { IncompleteStreamError, streamChat } from "@/server/providers";
import type { ProviderConnection, ProviderKind } from "@/core/types";

function sse(chunks: string[], hang = false) {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        if (!hang) c.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );
}
const prov = (kind: ProviderKind): ProviderConnection => ({ id: "p", kind, name: kind, baseUrl: "https://example.test/v1", createdAt: "", hasSecret: true });
function run(kind: ProviderKind, signal = new AbortController().signal) {
  let text = "";
  const p = streamChat({ provider: prov(kind), apiKey: "k", model: "m", system: "s", turns: [{ role: "user", content: "hi" }], temperature: null, maxOutputTokens: 10, signal, onText: (d) => (text += d) });
  return { p, text: () => text };
}
afterEach(() => vi.unstubAllGlobals());

const oa = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;

describe("OpenAI 兼容流终态 (R6)", () => {
  it("[DONE] 正常结束", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([oa("你"), oa("好"), "data: [DONE]\n\n"])));
    const r = run("openai");
    await expect(r.p).resolves.toBeTruthy();
    expect(r.text()).toBe("你好");
  });
  it("末行无换行的 [DONE] 也算正常结束", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([oa("a"), "data: [DONE]"])));
    await expect(run("openai-compatible").p).resolves.toBeTruthy();
  });
  it("只有 finish_reason、没有 [DONE] 也算正常结束", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([oa("a"), `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`])));
    await expect(run("openai-compatible").p).resolves.toBeTruthy();
  });
  it("无终态 EOF 判为中断并保留部分输出", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([oa("部分")])));
    const r = run("openai");
    await expect(r.p).rejects.toBeInstanceOf(IncompleteStreamError);
    expect(r.text()).toBe("部分");
  });
});

describe("Anthropic 流终态 (R6)", () => {
  const ev = (o: object) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;
  const body = [
    ev({ type: "message_start", message: { usage: { input_tokens: 5, output_tokens: 1 } } }),
    ev({ type: "content_block_delta", delta: { type: "text_delta", text: "hi" } }),
  ];
  it("message_stop 正常结束", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([...body, ev({ type: "message_delta", usage: { output_tokens: 2 } }), ev({ type: "message_stop" })])));
    const u = await run("anthropic").p;
    expect(u.outputTokens).toBe(2);
  });
  it("缺少 message_stop 判为中断", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse(body)));
    await expect(run("anthropic").p).rejects.toBeInstanceOf(IncompleteStreamError);
  });
  it("取消不误判为中断", async () => {
    const ctrl = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => sse(body, true)));
    const r = run("anthropic", ctrl.signal);
    setTimeout(() => ctrl.abort(), 20);
    const res = await r.p.then(() => "ok", (e) => e);
    expect(res).not.toBeInstanceOf(IncompleteStreamError);
  });
});
