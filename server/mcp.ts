import "server-only";
import { spawn } from "node:child_process";
import type { McpServerConfig, McpToolInfo } from "@/core/types";

interface RpcResponse {
  id?: number | string;
  result?: unknown;
  error?: { code?: number; message?: string };
}

function parseMaybeSseJson(text: string): RpcResponse {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("MCP 服务返回空响应");
  if (trimmed.startsWith("{")) return JSON.parse(trimmed) as RpcResponse;
  // Streamable HTTP 可能以 SSE event/data 格式返回 JSON-RPC
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (payload && payload.startsWith("{")) return JSON.parse(payload) as RpcResponse;
    }
  }
  throw new Error("无法解析 MCP 服务响应格式");
}

async function httpRpc(url: string, method: string, params: unknown, id: number, sessionId: string | null, signal?: AbortSignal): Promise<{ res: RpcResponse; sessionId: string | null }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: ctrl.signal,
      redirect: "error",
    });
    if (!r.ok) throw new Error(`MCP HTTP ${r.status}`);
    const nextSession = r.headers.get("mcp-session-id") ?? sessionId;
    const text = await r.text();
    const res = parseMaybeSseJson(text);
    if (res.error) throw new Error(res.error.message || `MCP 错误 ${res.error.code ?? ""}`);
    return { res, sessionId: nextSession };
  } catch (e) {
    if (ctrl.signal.aborted && !signal?.aborted) throw new Error("连接 MCP 服务超时");
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function runStdioSession<T>(server: McpServerConfig, fn: (call: (method: string, params: unknown) => Promise<unknown>) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const child = spawn(server.command, server.args, {
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
  });
  let buf = "";
  let nextId = 1;
  let stderr = "";
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  const failAll = (err: Error) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };

  child.on("error", (e) => failAll(new Error(`无法启动 MCP 命令「${server.command}」：${e.message}`)));
  child.on("exit", (code) => {
    if (pending.size) failAll(new Error(`MCP 进程提前退出（代码 ${code ?? "?"}）${stderr ? `：${stderr.slice(0, 200)}` : ""}`));
  });
  child.stderr?.on("data", (d) => {
    if (stderr.length < 600) stderr += String(d);
  });
  child.stdout?.on("data", (d) => {
    buf += String(d);
    let idx: number;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith("{")) continue;
      try {
        const msg = JSON.parse(line) as RpcResponse;
        if (typeof msg.id === "number" && pending.has(msg.id)) {
          const p = pending.get(msg.id)!;
          pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || "MCP 调用失败"));
          else p.resolve(msg.result);
        }
      } catch {
        // 忽略非 JSON 日志行
      }
    }
  });

  const onAbort = () => {
    failAll(new Error("已取消"));
    child.kill();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const call = (method: string, params: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`MCP 请求 ${method} 超时`));
      }, 15_000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      child.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

  try {
    await call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "Prism AgentDock", version: "0.1.0" } });
    child.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) + "\n");
    return await fn(call);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      child.kill();
    } catch {}
  }
}

function normalizeTools(raw: unknown): McpToolInfo[] {
  const list = (raw as { tools?: unknown[] } | null)?.tools;
  if (!Array.isArray(list)) return [];
  return list
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object" && typeof (t as { name?: unknown }).name === "string")
    .map((t) => ({
      name: String(t.name),
      description: typeof t.description === "string" ? t.description : "",
      inputSchema: t.inputSchema && typeof t.inputSchema === "object" ? (t.inputSchema as Record<string, unknown>) : undefined,
    }));
}

function formatCallResult(raw: unknown): string {
  const r = raw as { content?: { type?: string; text?: string }[]; isError?: boolean } | null;
  if (!r) return "(空结果)";
  if (Array.isArray(r.content)) {
    const text = r.content
      .map((c) => (typeof c.text === "string" ? c.text : JSON.stringify(c)))
      .join("\n")
      .trim();
    if (r.isError) throw new Error(text || "MCP 工具返回错误");
    return text || "(空结果)";
  }
  return JSON.stringify(r);
}

/** 连接 MCP 服务器并获取其提供的工具列表 */
export async function discoverMcpTools(server: McpServerConfig): Promise<McpToolInfo[]> {
  if (server.transport === "stdio") {
    return runStdioSession(server, async (call) => normalizeTools(await call("tools/list", {})));
  }
  const init = await httpRpc(
    server.url,
    "initialize",
    { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "Prism AgentDock", version: "0.1.0" } },
    1,
    null
  );
  const listed = await httpRpc(server.url, "tools/list", {}, 2, init.sessionId);
  return normalizeTools(listed.res.result);
}

/** 执行 MCP 服务器上的指定工具 */
export async function callMcpTool(server: McpServerConfig, toolName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
  if (server.transport === "stdio") {
    return runStdioSession(server, async (call) => formatCallResult(await call("tools/call", { name: toolName, arguments: args })), signal);
  }
  const init = await httpRpc(
    server.url,
    "initialize",
    { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "Prism AgentDock", version: "0.1.0" } },
    1,
    null,
    signal
  );
  const called = await httpRpc(server.url, "tools/call", { name: toolName, arguments: args }, 2, init.sessionId, signal);
  return formatCallResult(called.res.result);
}
