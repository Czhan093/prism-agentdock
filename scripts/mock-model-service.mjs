// 本地模拟模型服务（OpenAI 兼容协议，只监听 127.0.0.1）：自动测试与桌面验收共用，不访问网络、不产生费用。
// 记录收到的每个请求，用来核对“这次回答实际发给模型的资料”和“后台整理有没有发生”。
import http from "node:http";

const CHAIN_MARKER = "[[PRISM_MEMORY_CHAIN]]";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 默认的整理结果：与内置演示模型一致——摘要 = 已有摘要 + 用户说过的话，事实 = 用户自述的句子 */
function defaultChain(prompt) {
  const userLines = prompt.split("\n").filter((l) => l.startsWith("用户：")).map((l) => l.slice(3).trim());
  const prev = /已有摘要：\n([\s\S]*?)\n\n新的对话内容/.exec(prompt)?.[1]?.trim();
  const summary = [prev && prev !== "（无）" ? prev : "", `用户谈到：${userLines.join("；").slice(0, 160)}`].filter(Boolean).join(" ");
  const facts = userLines.flatMap((l) => l.split(/[。！？!?]/)).map((x) => x.trim()).filter((x) => /我(叫|是|喜欢|住在|养)/.test(x)).slice(0, 3);
  return { summary: summary.slice(0, 400), facts };
}

/**
 * @param {{ models?: string[], modelsDelayMs?: number, chainDelayMs?: number }} [opts]
 * 返回的 state 可以在运行中修改：models / modelsDelayMs / chainDelayMs / chainFails（整理请求返回 500）。
 */
export async function startMockService(opts = {}) {
  const state = { models: opts.models ?? ["solo-model"], modelsDelayMs: opts.modelsDelayMs ?? 0, chainDelayMs: opts.chainDelayMs ?? 0, chainFails: false };
  /** @type {{ kind: "models" | "chat" | "chain", at: number, text: string, body?: any }[]} */
  const requests = [];
  let replies = 0;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    try {
      if (req.method === "GET" && url.pathname === "/v1/models") {
        requests.push({ kind: "models", at: Date.now(), text: "" });
        await sleep(state.modelsDelayMs);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ data: state.models.map((id) => ({ id })) }));
      }
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        let raw = "";
        for await (const c of req) raw += c;
        const body = JSON.parse(raw);
        const text = body.messages.map((m) => m.content).join("\n");
        const isChain = text.includes(CHAIN_MARKER);
        requests.push({ kind: isChain ? "chain" : "chat", at: Date.now(), text, body });
        let out;
        if (isChain) {
          await sleep(state.chainDelayMs);
          if (state.chainFails) {
            res.writeHead(500, { "content-type": "application/json" });
            return res.end(JSON.stringify({ error: { message: "mock chain failure" } }));
          }
          out = JSON.stringify(defaultChain(body.messages[body.messages.length - 1].content));
        } else out = `模拟回答 #${++replies}`; // 不复述上下文，避免把早期内容带进后面的消息
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: out } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
        return res.end("data: [DONE]\n\n");
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: String(e) } }));
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    state,
    requests,
    /** 普通聊天请求（不含整理请求） */
    chats: () => requests.filter((r) => r.kind === "chat"),
    /** 后台整理请求 */
    chains: () => requests.filter((r) => r.kind === "chain"),
    close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(() => r(undefined)))),
  };
}
