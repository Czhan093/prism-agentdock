// 领域类型：不依赖 Next.js、SQLite 或任何宿主。

export type ProviderKind = "mock" | "openai" | "anthropic" | "openai-compatible";

export interface ProviderConnection {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  createdAt: string;
  /** 本次服务进程内是否持有密钥（密钥本身从不返回给 UI） */
  hasSecret: boolean;
  /** 是否已通过系统加密记住密钥（重启自动恢复） */
  remembered?: boolean;
}

/** 模型参数支持情况：未知或不支持的参数不会在界面中提供，也不会发送 */
export type ParamSupport = "supported" | "unsupported" | "unknown";
export interface ModelParams {
  temperature: ParamSupport;
}

/** 模型配置：属于某个 API 连接；同一连接可有多个模型 */
export interface ModelConfig {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  enabled: boolean;
  params: ModelParams;
  createdAt: string;
  updatedAt: string;
}

/** 人格：一份可编辑的设定文本。只影响说话方式与工作习惯，不授予任何权限或能力。 */
export interface Persona {
  id: string;
  name: string;
  text: string;
  /** 来源模板（内置模板 key），用于“恢复默认” */
  templateKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonaTemplate {
  key: string;
  name: string;
  summary: string;
  text: string;
}

/** 助手工具权限配置：默认关闭，新增插件或工具默认不授权 */
export interface AgentToolsConfig {
  enabled: boolean;
  allowedIds: string[];
}

/**
 * 助手配置（保存为不可原地覆盖的版本；会话持有快照）。
 * providerId/model 由所选模型配置在保存时解析写入，运行时只读快照。
 * role/rules 为旧版 Agent 字段，仅旧快照使用。
 */
export interface AgentConfig {
  name: string;
  persona: string;
  personaId: string | null;
  modelConfigId: string | null;
  providerId: string;
  model: string;
  temperature: number | null;
  color: string;
  role?: string;
  rules?: string;
  /** 长期记忆（记忆链）：自动整理较早对话、自动调用相关记忆。未设置时视为开启 */
  memory?: { auto: boolean };
  /** 工具与插件权限（默认不开启、默认不授权） */
  tools?: AgentToolsConfig;
}

export interface Agent extends AgentConfig {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export type ConversationKind = "direct" | "group";

export interface GroupParticipant {
  agentId: string;
  agentRevision: number;
  snapshot: AgentConfig;
  position: number;
}

export interface TeamStep {
  agentId: string;
  role: string;
  task: string;
}
export interface TeamPlan {
  id: string;
  steps: (TeamStep & { key: string })[];
}
export interface PlanRequest {
  id: string;
  from: number;
  scope: "one" | "remaining";
}

export interface Conversation {
  teamPlan?: TeamPlan;
  id: string;
  workspaceId: string;
  kind: ConversationKind;
  agentId: string;
  agentRevision: number;
  snapshot: AgentConfig;
  title: string;
  groupGoal: string;
  participants: GroupParticipant[];
  isOpen: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type MessageRole = "user" | "assistant" | "handoff";
export type MessageStatus = "complete" | "streaming" | "cancelled" | "error" | "interrupted";

export interface HandoffMeta {
  handoffId: string;
  sourceConversationId: string;
  sourceTitle: string;
  sourceAgentName: string;
  task: string;
  /** 用户在目标会话中可以把资料卡移出上下文 */
  excluded?: boolean;
}

export interface Usage {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  /** actual: 提供商回传；estimated: 本地估算；unknown: 无法获得 */
  source: "actual" | "estimated" | "unknown";
}

/** 常用协作小组模板：一键拉起固定团队和目标 */
export interface GroupTemplate {
  steps?: TeamStep[];
  id: string;
  name: string;
  goal: string;
  agentIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** 内置工具标识 */
export type BuiltinToolId = "builtin:web_search" | "builtin:web_fetch" | "builtin:read_files" | "builtin:write_note";

/** 平台级内置工具设置 */
export interface ToolsSettings {
  enabledBuiltins: BuiltinToolId[];
  allowedDirs: string[];
}

/** MCP 扩展服务器配置（支持 HTTP/Streamable-HTTP 与本地 Stdio） */
export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: "http" | "stdio";
  url: string;
  command: string;
  args: string[];
  enabled: boolean;
  tools: McpToolInfo[];
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 单次工具调用记录（保存在消息 meta 中用于透明展示） */
export interface ToolCallRecord {
  id: string;
  toolId: string;
  name: string;
  label: string;
  args: string;
  result: string;
  ok: boolean;
  status: "running" | "done" | "error";
}

export interface MessageMeta {
  planStep?: { key: string; index: number; role: string; task: string };
  /** 本次回答用到的长期记忆：自动调用的记忆数量、是否参考了较早对话的摘要 */
  memoryUsed?: { recalled: number; summary: boolean };
  /** 用户把这条消息移出上下文：之后不发送给模型，也不参与摘要整理；原文仍保存、可随时放回（资料卡用 handoff.excluded） */
  excluded?: boolean;
  /** 群聊中发言助手的身份信息 */
  speaker?: { agentId: string; name: string; color: string };
  /** 推理模型的思考过程（折叠展示） */
  reasoning?: string;
  /** 本次回答期间调用过的工具与结果（透明展示） */
  toolCalls?: ToolCallRecord[];
  handoff?: HandoffMeta;
  usage?: Usage;
  /** Per-request estimates and usage, without duplicating prompt text or credentials. */
  requests?: { estimatedInput: number; budget: number; tools: string[]; usage?: Usage }[];
  model?: string;
  error?: string;
  trimmedCount?: number;
}

export interface Message {
  id: string;
  conversationId: string;
  sequence: number;
  role: MessageRole;
  content: string;
  status: MessageStatus;
  runId: string | null;
  meta: MessageMeta;
  createdAt: string;
}

export interface Memory {
  id: string;
  scope: "agent" | "workspace";
  workspaceId: string;
  agentId: string | null;
  content: string;
  sourceMessageId: string | null;
  pinned: boolean;
  createdAt: string;
  /** user：手动添加或保存；auto：记忆链自动抽取 */
  origin?: "user" | "auto";
  /** 在“不再记住”名单里：文字只用于整理时比对，不会被调用或发送给模型 */
  blocked?: boolean;
  /** 来源对话（仅记忆库列表返回）：hasSummary 表示该对话当前有摘要，其中可能含有相同内容 */
  source?: { conversationId: string; title: string; hasSummary: boolean };
}

/** Provider 统一消息格式。资料卡以 user 消息投递，带来源标签，不进入系统指令。 */
export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface BuiltContext {
  groupSpeaker?: { name: string; english: boolean };
  system: string;
  turns: ChatTurn[];
  estimatedInputTokens: number;
  budget: number;
  trimmedCount: number;
  manifest: { kind: "identity" | "message" | "handoff" | "memory" | "summary"; id: string; tokens: number }[];
  /** 本次是否带上了较早对话的摘要，以及自动调用的记忆 ID */
  usedSummary?: boolean;
  recalledIds?: string[];
}
