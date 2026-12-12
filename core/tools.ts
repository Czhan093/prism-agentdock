import type { AgentConfig, BuiltinToolId, McpServerConfig, ToolsSettings } from "./types";

export interface BuiltinToolMeta {
  id: BuiltinToolId;
  fnName: string;
  label: string;
  shortLabel: string;
  summary: string;
  needsDirs?: boolean;
}

/** 平台内置工具目录（纯元数据，前后端共用） */
export const BUILTIN_TOOLS: BuiltinToolMeta[] = [
  {
    id: "builtin:web_search",
    fnName: "web_search",
    label: "联网查资料",
    shortLabel: "联网搜索",
    summary: "搜索公开网页摘要和链接，适合调研、查最新资料与核实信息（无需额外搜索 Key）。",
  },
  {
    id: "builtin:web_fetch",
    fnName: "web_fetch",
    label: "读取网页内容",
    shortLabel: "抓网页",
    summary: "打开指定的公开 http(s) 网址并提取正文，方便助手精读文章、文档或竞品页面。",
  },
  {
    id: "builtin:read_files",
    fnName: "read_local_files",
    label: "读取本地文件",
    shortLabel: "读文件",
    summary: "浏览和读取你明确授权的本地文件夹里的文档、笔记或代码；不会越权访问其他目录。",
    needsDirs: true,
  },
  {
    id: "builtin:write_note",
    fnName: "save_local_note",
    label: "保存本地文档",
    shortLabel: "写文档",
    summary: "在已授权文件夹里保存 Markdown/文本报告或方案草稿，把讨论成果直接落盘。",
    needsDirs: true,
  },
];

export const DEFAULT_TOOLS_SETTINGS: ToolsSettings = {
  enabledBuiltins: ["builtin:web_search", "builtin:web_fetch"],
  allowedDirs: [],
};

export function normalizeToolsSettings(raw: unknown): ToolsSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_TOOLS_SETTINGS, enabledBuiltins: [...DEFAULT_TOOLS_SETTINGS.enabledBuiltins], allowedDirs: [] };
  const r = raw as { enabledBuiltins?: unknown; allowedDirs?: unknown };
  const validIds = new Set<string>(BUILTIN_TOOLS.map((t) => t.id));
  const enabledBuiltins = Array.isArray(r.enabledBuiltins)
    ? [...new Set(r.enabledBuiltins.filter((x): x is BuiltinToolId => typeof x === "string" && validIds.has(x)))]
    : [...DEFAULT_TOOLS_SETTINGS.enabledBuiltins];
  const allowedDirs = Array.isArray(r.allowedDirs)
    ? [...new Set(r.allowedDirs.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()))]
    : [];
  return { enabledBuiltins, allowedDirs };
}

/** 列出当前平台已启用的所有工具/插件 ID（用于助手页“一键全选当前已启用工具”） */
export function allEnabledToolIds(settings: ToolsSettings, mcpServers: McpServerConfig[]): string[] {
  return [...settings.enabledBuiltins, ...mcpServers.filter((s) => s.enabled).map((s) => `mcp:${s.id}`)];
}

/** 某个助手当前实际可用的工具/插件 ID 列表（仅返回助手开启且授权、且平台也已启用的项） */
export function effectiveAgentToolIds(agent: Pick<AgentConfig, "tools">, settings: ToolsSettings, mcpServers: McpServerConfig[]): string[] {
  if (!agent.tools?.enabled) return [];
  const enabled = new Set(allEnabledToolIds(settings, mcpServers));
  return agent.tools.allowedIds.filter((id) => enabled.has(id));
}

export function builtinMeta(id: string): BuiltinToolMeta | undefined {
  return BUILTIN_TOOLS.find((t) => t.id === id);
}
