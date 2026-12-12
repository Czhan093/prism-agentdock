import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, McpServerConfig, ToolsSettings } from "@/core/types";
import { effectiveAgentToolIds } from "@/core/tools";
import * as repo from "./repo";
import { callMcpTool } from "./mcp";

export interface RuntimeTool {
  toolId: string;
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>, signal?: AbortSignal) => Promise<string>;
}

const MAX_RESULT_CHARS = 8000;
const BLOCKED_WRITE_EXT = new Set([".exe", ".bat", ".cmd", ".ps1", ".vbs", ".msi", ".dll", ".com", ".scr", ".sh"]);

/** 严格路径沙盒：目标路径必须位于用户明确授权的目录之内，禁止目录穿越或符号链接逃逸 */
export function resolveSafePath(requestedPath: string, allowedDirs: string[], opts: { forWrite?: boolean } = {}): string {
  const roots = allowedDirs
    .map((d) => {
      try {
        return fs.realpathSync(path.resolve(d));
      } catch {
        return path.resolve(d);
      }
    })
    .filter(Boolean);
  if (roots.length === 0) {
    throw new Error("还没有配置允许访问的本地文件夹。请先到左侧“工具”页面添加授权文件夹。");
  }

  const raw = requestedPath.trim();
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(roots[0], raw);
  let resolved = candidate;
  if (fs.existsSync(candidate)) {
    resolved = fs.realpathSync(candidate);
  } else if (opts.forWrite) {
    const parent = path.dirname(candidate);
    if (fs.existsSync(parent)) resolved = path.join(fs.realpathSync(parent), path.basename(candidate));
  }

  const inside = roots.some((root) => {
    const rel = path.relative(root, resolved);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
  if (!inside) {
    throw new Error(`无权访问该路径（不在已授权的本地文件夹内）：${requestedPath}`);
  }
  if (opts.forWrite && BLOCKED_WRITE_EXT.has(path.extname(resolved).toLowerCase())) {
    throw new Error("出于安全限制，不允许写入可执行脚本或程序文件；请保存为 .md / .txt / .json 等文档格式");
  }
  return resolved;
}

/** 校验公开 HTTP(S) 网址，阻止访问内网、本机回环或云元数据地址（防 SSRF） */
export function validatePublicUrl(rawUrl: string): URL {
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    throw new Error("网址格式无效");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("仅支持 http/https 公开网址");
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("出于安全限制，网页抓取工具不允许访问本机或内网地址");
  }
  return u;
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(br|p|div|li|h[1-6]|tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function runWebSearch(query: string, signal?: AbortSignal): Promise<string> {
  const q = query.trim();
  if (!q) throw new Error("请提供搜索关键词");
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PrismAgentDock/0.1" },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`搜索请求失败（HTTP ${res.status}）`);
    const html = await res.text();
    const results: { title: string; link: string; snippet: string }[] = [];
    const blockRe = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/div>)?/gi;
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(html)) && results.length < 6) {
      let link = m[1];
      const uddg = /uddg=([^&]+)/.exec(link);
      if (uddg) link = decodeURIComponent(uddg[1]);
      const title = stripHtml(m[2]);
      const snippet = stripHtml(m[3] || m[4] || "");
      if (title) results.push({ title, link, snippet });
    }
    if (!results.length) return `未找到关于「${q}」的公开搜索结果（可尝试换更简短的关键词）。`;
    return results.map((r, i) => `${i + 1}. ${r.title}\n   链接：${r.link}${r.snippet ? `\n   摘要：${r.snippet}` : ""}`).join("\n\n");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function runWebFetch(rawUrl: string, signal?: AbortSignal): Promise<string> {
  const u = validatePublicUrl(rawUrl);
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(u.toString(), {
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PrismAgentDock/0.1", accept: "text/html,text/plain,application/json" },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`网页请求失败（HTTP ${res.status}）`);
    const text = (await res.text()).slice(0, 200_000);
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1];
    const body = stripHtml(text).slice(0, 6000);
    return `${title ? `标题：${stripHtml(title)}\n` : ""}来源：${u.toString()}\n\n${body || "（网页未提取到可见正文）"}`;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

function runReadLocalFiles(args: Record<string, unknown>, allowedDirs: string[]): string {
  const action = args.action === "read" ? "read" : "list";
  const target = typeof args.path === "string" ? args.path.trim() : "";
  if (action === "list" && !target) {
    if (!allowedDirs.length) throw new Error("还没有配置允许访问的本地文件夹。请先到左侧“工具”页面添加授权文件夹。");
    return `已授权的本地文件夹：\n${allowedDirs.map((d) => `- ${d}`).join("\n")}\n\n可传入其中某个目录路径来列出文件，或传入文件路径读取内容。`;
  }
  const safe = resolveSafePath(target, allowedDirs);
  const st = fs.statSync(safe);
  if (action === "list" || st.isDirectory()) {
    if (!st.isDirectory()) throw new Error("指定路径是文件而非文件夹，请使用 action='read'");
    const entries = fs.readdirSync(safe, { withFileTypes: true }).slice(0, 100);
    if (!entries.length) return `目录为空：${safe}`;
    return `目录 ${safe} 内容：\n${entries.map((e) => `${e.isDirectory() ? "[目录]" : "[文件]"} ${e.name}`).join("\n")}`;
  }
  if (st.size > 512 * 1024) throw new Error("文件超过 512 KB，暂不支持一次完整读取");
  const content = fs.readFileSync(safe, "utf8");
  return `文件：${safe}\n\n${content.slice(0, MAX_RESULT_CHARS)}`;
}

function runSaveLocalNote(args: Record<string, unknown>, allowedDirs: string[]): string {
  const target = typeof args.path === "string" ? args.path.trim() : "";
  const content = typeof args.content === "string" ? args.content : "";
  if (!target) throw new Error("请提供要保存的文件名或路径（例如 report.md）");
  if (!content.trim()) throw new Error("保存内容不能为空");
  const safe = resolveSafePath(target, allowedDirs, { forWrite: true });
  fs.mkdirSync(path.dirname(safe), { recursive: true });
  fs.writeFileSync(safe, content, "utf8");
  return `已保存本地文档：${safe}（${content.length} 字）`;
}

function sanitizeFnName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
}

/** 根据助手快照权限 + 平台当前已启用的工具与 MCP 插件，构建该助手本次可用的工具列表 */
export function buildAgentTools(agent: AgentConfig, overrideSettings?: ToolsSettings, overrideServers?: McpServerConfig[]): RuntimeTool[] {
  const settings = overrideSettings ?? repo.getToolsSettings();
  const servers = overrideServers ?? repo.listMcpServers();
  const allowed = new Set(effectiveAgentToolIds(agent, settings, servers));
  if (!allowed.size) return [];

  const out: RuntimeTool[] = [];

  if (allowed.has("builtin:web_search")) {
    out.push({
      toolId: "builtin:web_search",
      name: "web_search",
      label: "联网查资料",
      description: "搜索互联网公开网页信息，返回标题、链接和摘要。适合查找最新资料、行业数据或核实事实。",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "要搜索的关键词" } },
        required: ["query"],
      },
      execute: (args, signal) => runWebSearch(String(args.query ?? ""), signal),
    });
  }

  if (allowed.has("builtin:web_fetch")) {
    out.push({
      toolId: "builtin:web_fetch",
      name: "web_fetch",
      label: "读取网页内容",
      description: "抓取指定公开 http/https 网页的正文文本，适合精读搜索到的文章或用户给出的链接。",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "完整的 http:// 或 https:// 网址" } },
        required: ["url"],
      },
      execute: (args, signal) => runWebFetch(String(args.url ?? ""), signal),
    });
  }

  if (allowed.has("builtin:read_files")) {
    out.push({
      toolId: "builtin:read_files",
      name: "read_local_files",
      label: "读取本地文件",
      description: "列出已授权本地文件夹的内容，或读取其中某个文本/Markdown/代码文件。action='list' 列出目录（path 留空可查看所有已授权文件夹），action='read' 读取指定文件。",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "read"], description: "操作类型：list 列出目录，read 读取文件" },
          path: { type: "string", description: "文件或目录路径（可填相对路径或完整路径；list 时留空可列出已授权目录）" },
        },
        required: ["action"],
      },
      execute: async (args) => runReadLocalFiles(args, settings.allowedDirs),
    });
  }

  if (allowed.has("builtin:write_note")) {
    out.push({
      toolId: "builtin:write_note",
      name: "save_local_note",
      label: "保存本地文档",
      description: "把整理的报告、方案或草稿保存为本地文本/Markdown 文件（仅限已授权文件夹内）。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "文件名或路径，例如 summary.md" },
          content: { type: "string", description: "要写入的完整文本内容" },
        },
        required: ["path", "content"],
      },
      execute: async (args) => runSaveLocalNote(args, settings.allowedDirs),
    });
  }

  for (const srv of servers) {
    if (!srv.enabled || !allowed.has(`mcp:${srv.id}`)) continue;
    const prefix = `mcp_${srv.id.slice(0, 6)}_`;
    for (const t of srv.tools) {
      out.push({
        toolId: `mcp:${srv.id}`,
        name: sanitizeFnName(`${prefix}${t.name}`),
        label: `${srv.name} · ${t.name}`,
        description: t.description || `来自 MCP 插件「${srv.name}」的工具 ${t.name}`,
        parameters: t.inputSchema ?? { type: "object", properties: {} },
        execute: (args, signal) => callMcpTool(srv, t.name, args, signal),
      });
    }
  }

  return out;
}

export async function executeRuntimeTool(
  tools: RuntimeTool[],
  fnName: string,
  rawArgs: string,
  signal?: AbortSignal
): Promise<{ tool: RuntimeTool | null; ok: boolean; result: string }> {
  const tool = tools.find((t) => t.name === fnName) ?? null;
  if (!tool) return { tool: null, ok: false, result: `未找到或未授权调用工具：${fnName}` };
  let parsed: Record<string, unknown> = {};
  if (rawArgs.trim()) {
    try {
      const v = JSON.parse(rawArgs);
      if (v && typeof v === "object") parsed = v as Record<string, unknown>;
    } catch {
      return { tool, ok: false, result: `工具参数不是合法 JSON：${rawArgs.slice(0, 120)}` };
    }
  }
  try {
    const out = await tool.execute(parsed, signal);
    return { tool, ok: true, result: out.slice(0, MAX_RESULT_CHARS) };
  } catch (e) {
    return { tool, ok: false, result: e instanceof Error ? e.message : String(e) };
  }
}
