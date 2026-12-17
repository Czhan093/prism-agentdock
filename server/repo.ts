import "server-only";
import { db, now, scrubWal, tx, uid } from "./db";
import type {
  Agent,
  AgentConfig,
  Conversation,
  ConversationKind,
  GroupParticipant,
  GroupTemplate,
  McpServerConfig,
  McpToolInfo,
  Memory,
  Message,
  MessageMeta,
  ModelConfig,
  ModelParams,
  Persona,
  ProviderConnection,
  ProviderKind,
  ToolsSettings,
} from "@/core/types";
import { hasSecret, isRemembered } from "./secrets";
import { personaLengthError } from "@/core/personas";
import { normalizeToolsSettings } from "@/core/tools";
import type { TeamPlan, TeamStep } from "@/core/types";
import { matchingPrefix, planProblem, MAX_GOAL } from "@/core/team-plan";
import { normalizeLocale, t as translate, type MessageKey } from "@/core/i18n";

type Row = Record<string, unknown>;
function j<T>(s: unknown, d: T): T {
  return typeof s === "string" ? (JSON.parse(s) as T) : d;
}
const nextPos = () => Number((db().prepare("SELECT COALESCE(MAX(position),0)+1 AS p FROM conversations").get() as Row).p);

// ---------- settings ----------
export function getSetting(key: string): string | null {
  const r = db().prepare("SELECT value FROM settings WHERE key=?").get(key) as Row | undefined;
  return r ? String(r.value) : null;
}
export function setSetting(key: string, value: string) {
  db().prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
}

// ---------- workspace ----------
export function defaultWorkspaceId(): string {
  const r = db().prepare("SELECT id FROM workspaces ORDER BY created_at LIMIT 1").get() as Row | undefined;
  if (r) return String(r.id);
  const id = uid();
  db().prepare("INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)").run(id, "我的工作空间", now());
  return id;
}

// ---------- providers ----------
const toProvider = (r: Row): ProviderConnection => ({
  id: String(r.id),
  kind: r.kind as ProviderKind,
  name: String(r.name),
  baseUrl: String(r.base_url),
  createdAt: String(r.created_at),
  hasSecret: r.kind === "mock" || hasSecret(String(r.id)),
  remembered: r.kind !== "mock" && isRemembered(String(r.id)),
});
export function listProviders(): ProviderConnection[] {
  return (db().prepare("SELECT * FROM providers ORDER BY created_at").all() as Row[]).map(toProvider);
}
export function getProvider(id: string): ProviderConnection | null {
  const r = db().prepare("SELECT * FROM providers WHERE id=?").get(id) as Row | undefined;
  return r ? toProvider(r) : null;
}
export function createProvider(p: { kind: ProviderKind; name: string; baseUrl: string }): ProviderConnection {
  const id = uid();
  db().prepare("INSERT INTO providers(id,kind,name,base_url,created_at) VALUES(?,?,?,?,?)").run(id, p.kind, p.name, p.baseUrl, now());
  return getProvider(id)!;
}
export function updateProvider(id: string, patch: { name?: string; baseUrl?: string }) {
  if (patch.name !== undefined) db().prepare("UPDATE providers SET name=? WHERE id=?").run(patch.name, id);
  if (patch.baseUrl !== undefined) db().prepare("UPDATE providers SET base_url=? WHERE id=?").run(patch.baseUrl, id);
  return getProvider(id);
}

// ---------- model configs ----------
const toModel = (r: Row): ModelConfig => ({
  id: String(r.id),
  providerId: String(r.provider_id),
  modelId: String(r.model_id),
  displayName: String(r.display_name),
  enabled: Number(r.enabled) === 1,
  params: j<ModelParams>(r.params, { temperature: "unknown" }),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});
export function listModels(providerId?: string): ModelConfig[] {
  const rows = providerId
    ? db().prepare("SELECT * FROM model_configs WHERE provider_id=? ORDER BY created_at").all(providerId)
    : db().prepare("SELECT * FROM model_configs ORDER BY created_at").all();
  return (rows as Row[]).map(toModel);
}
export function getModel(id: string): ModelConfig | null {
  const r = db().prepare("SELECT * FROM model_configs WHERE id=?").get(id) as Row | undefined;
  return r ? toModel(r) : null;
}
/** 同一连接下模型 ID 唯一：重复添加返回已有配置（不重复创建） */
export function createModel(m: { providerId: string; modelId: string; displayName?: string; params?: Partial<ModelParams> }): { model: ModelConfig; existed: boolean } {
  return tx(() => {
    if (!getProvider(m.providerId)) throw new Error("API 连接不存在");
    const modelId = m.modelId.trim();
    if (!modelId) throw new Error("请填写模型 ID");
    const ex = db().prepare("SELECT * FROM model_configs WHERE provider_id=? AND model_id=?").get(m.providerId, modelId) as Row | undefined;
    if (ex) return { model: toModel(ex), existed: true };
    const id = uid();
    const t = now();
    const params: ModelParams = { temperature: m.params?.temperature ?? "unknown" };
    db().prepare("INSERT INTO model_configs(id,provider_id,model_id,display_name,enabled,params,created_at,updated_at) VALUES(?,?,?,?,1,?,?,?)")
      .run(id, m.providerId, modelId, m.displayName?.trim() || modelId, JSON.stringify(params), t, t);
    return { model: getModel(id)!, existed: false };
  });
}
export function updateModel(id: string, patch: { displayName?: string; enabled?: boolean; params?: Partial<ModelParams>; modelId?: string }): ModelConfig {
  const cur = getModel(id);
  if (!cur) throw new Error("模型配置不存在");
  const nextId = patch.modelId?.trim();
  if (nextId && nextId !== cur.modelId) {
    // 只允许修改尚未被任何助手使用的模型 ID（引导中返回修改时使用），避免改变已有助手
    if (listAgents().some((a) => a.modelConfigId === id)) throw new Error("已有助手使用这个模型，不能修改模型 ID；请添加新模型");
    if (db().prepare("SELECT 1 FROM model_configs WHERE provider_id=? AND model_id=? AND id<>?").get(cur.providerId, nextId, id)) throw new Error("这个连接下已存在相同的模型 ID");
    db().prepare("UPDATE model_configs SET model_id=?, display_name=CASE WHEN display_name=model_id THEN ? ELSE display_name END WHERE id=?").run(nextId, nextId, id);
    return updateModel(id, { ...patch, modelId: undefined });
  }
  const params = { ...cur.params, ...(patch.params ?? {}) };
  db().prepare("UPDATE model_configs SET display_name=?, enabled=?, params=?, updated_at=? WHERE id=?").run(
    patch.displayName?.trim() || cur.displayName, (patch.enabled ?? cur.enabled) ? 1 : 0, JSON.stringify(params), now(), id
  );
  return getModel(id)!;
}

// ---------- personas ----------
const toPersona = (r: Row): Persona => ({
  id: String(r.id), name: String(r.name), text: String(r.text), templateKey: (r.template_key as string) ?? null,
  createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});
export function listPersonas(): Persona[] {
  return (db().prepare("SELECT * FROM personas WHERE deleted=0 ORDER BY created_at").all() as Row[]).map(toPersona);
}
export function getPersona(id: string): Persona | null {
  const r = db().prepare("SELECT * FROM personas WHERE id=? AND deleted=0").get(id) as Row | undefined;
  return r ? toPersona(r) : null;
}
export function savePersona(id: string | null, p: { name: string; text: string; templateKey?: string | null }): Persona {
  const name = p.name.trim();
  if (!name) throw new Error("请填写人格名称");
  if (!p.text.trim()) throw new Error("人格设定不能为空");
  const tooLong = personaLengthError(p.text);
  if (tooLong) throw new Error(tooLong);
  const t = now();
  if (!id) {
    id = uid();
    db().prepare("INSERT INTO personas(id,name,text,template_key,created_at,updated_at) VALUES(?,?,?,?,?,?)").run(id, name, p.text, p.templateKey ?? null, t, t);
  } else {
    if (!getPersona(id)) throw new Error("人格不存在");
    // 只修改人格模板本身；已有助手保存的是人格文本副本，会话持有助手快照，均不受影响
    db().prepare("UPDATE personas SET name=?, text=?, updated_at=? WHERE id=?").run(name, p.text, t, id);
  }
  return getPersona(id)!;
}
export function deletePersona(id: string) {
  db().prepare("UPDATE personas SET deleted=1 WHERE id=?").run(id);
}

export function deleteProvider(id: string) {
  tx(() => {
    db().prepare("DELETE FROM model_configs WHERE provider_id=?").run(id);
    db().prepare("DELETE FROM providers WHERE id=?").run(id);
  });
}

// ---------- agents ----------
const toAgent = (r: Row): Agent => ({
  ...j<AgentConfig>(r.config, {} as AgentConfig),
  id: String(r.id),
  revision: Number(r.revision),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});
export function agentConfigOf(a: Agent): AgentConfig {
  const c: AgentConfig = {
    name: a.name, persona: a.persona ?? "", personaId: a.personaId ?? null, modelConfigId: a.modelConfigId ?? null,
    providerId: a.providerId, model: a.model, temperature: a.temperature, color: a.color,
  };
  if (a.role !== undefined) c.role = a.role;
  if (a.rules !== undefined) c.rules = a.rules;
  if (a.memory !== undefined) c.memory = { auto: a.memory.auto !== false };
  if (a.tools !== undefined) c.tools = { enabled: !!a.tools.enabled, allowedIds: [...a.tools.allowedIds] };
  return c;
}
export function listAgents(): Agent[] {
  return (db().prepare("SELECT * FROM agents WHERE deleted=0 ORDER BY created_at").all() as Row[]).map(toAgent);
}
export function getAgent(id: string): Agent | null {
  const r = db().prepare("SELECT * FROM agents WHERE id=?").get(id) as Row | undefined;
  return r ? toAgent(r) : null;
}
export function saveAgent(id: string | null, config: AgentConfig): Agent {
  return tx(() => {
    const t = now();
    const s = JSON.stringify(config);
    let agentId = id;
    if (!agentId) {
      agentId = uid();
      db().prepare("INSERT INTO agents(id,revision,config,created_at,updated_at) VALUES(?,?,?,?,?)").run(agentId, 1, s, t, t);
      db().prepare("INSERT INTO agent_revisions(agent_id,revision,config,created_at) VALUES(?,?,?,?)").run(agentId, 1, s, t);
    } else {
      const cur = getAgent(agentId);
      if (!cur) throw new Error("Agent 不存在");
      const rev = cur.revision + 1; // 版本不可原地覆盖
      db().prepare("UPDATE agents SET revision=?, config=?, updated_at=? WHERE id=?").run(rev, s, t, agentId);
      db().prepare("INSERT INTO agent_revisions(agent_id,revision,config,created_at) VALUES(?,?,?,?)").run(agentId, rev, s, t);
    }
    return getAgent(agentId)!;
  });
}
export function deleteAgent(id: string) {
  db().prepare("UPDATE agents SET deleted=1 WHERE id=?").run(id);
}

// ---------- conversations ----------
const toParticipant = (r: Row): GroupParticipant => ({
  agentId: String(r.agent_id),
  agentRevision: Number(r.agent_revision),
  snapshot: j<AgentConfig>(r.snapshot, {} as AgentConfig),
  position: Number(r.position),
});
export function listParticipants(conversationId: string): GroupParticipant[] {
  return (db().prepare("SELECT * FROM conversation_participants WHERE conversation_id=? ORDER BY position").all(conversationId) as Row[]).map(toParticipant);
}
const toConv = (r: Row): Conversation => {
  const kind: ConversationKind = r.kind === "group" ? "group" : "direct";
  const id = String(r.id);
  return {
    id,
    workspaceId: String(r.workspace_id),
    kind,
    agentId: String(r.agent_id),
    agentRevision: Number(r.agent_revision),
    snapshot: j<AgentConfig>(r.snapshot, {} as AgentConfig),
    title: String(r.title),
    groupGoal: String(r.group_goal ?? ""),
    teamPlan: j<TeamPlan | undefined>(r.team_plan, undefined),
    participants: kind === "group" ? listParticipants(id) : [],
    isOpen: Number(r.is_open) === 1,
    position: Number(r.position),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
};
export function listConversations(): Conversation[] {
  return (db().prepare("SELECT * FROM conversations ORDER BY updated_at DESC").all() as Row[]).map(toConv);
}
export function getConversation(id: string): Conversation | null {
  const r = db().prepare("SELECT * FROM conversations WHERE id=?").get(id) as Row | undefined;
  return r ? toConv(r) : null;
}
export function createConversation(agentId: string, title: string): Conversation {
  const a = getAgent(agentId);
  if (!a) throw new Error("Agent 不存在");
  const id = uid();
  const t = now();
  db()
    .prepare(
      "INSERT INTO conversations(id,workspace_id,kind,agent_id,agent_revision,snapshot,title,group_goal,is_open,position,created_at,updated_at) VALUES(?,?,'direct',?,?,?,?,?,1,?,?,?)"
    )
    .run(id, defaultWorkspaceId(), agentId, a.revision, JSON.stringify(agentConfigOf(a)), title, "", nextPos(), t, t);
  return getConversation(id)!;
}
export function planError(key: MessageKey) {
  return translate(normalizeLocale(getSetting("locale")), key);
}

function checkedSteps(goal: string, steps: TeamStep[], ids: string[]): TeamStep[] {
  const problem = planProblem(goal, steps, ids);
  if (problem) throw new Error(planError(problem));
  return steps.map(s => ({ agentId: s.agentId, role: s.role.trim(), task: s.task.trim() }));
}

function savePlan(id: string, goal: string, steps: TeamStep[] | null, ids: string[], previous?: TeamPlan) {
  let plan: TeamPlan | null = null;
  if (steps !== null) {
    const valid = checkedSteps(goal, steps, ids);
    const keep = matchingPrefix(previous, valid);
    plan = { id: uid(), steps: valid.map((step, i) => ({ ...step, key: i < keep ? previous!.steps[i].key : uid() })) };
  }
  db().prepare("UPDATE conversations SET team_plan=? WHERE id=?").run(plan ? JSON.stringify(plan) : null, id);
}

export function createGroupConversation(input: { title?: string; groupGoal?: string; agentIds: string[]; steps?: TeamStep[] }): Conversation {
  return tx(() => {
    const uniqueIds = [...new Set(input.agentIds.filter(Boolean))];
    if (uniqueIds.length < 2) throw new Error("协作群聊至少需要选择 2 位不同的助手");
    const agents = uniqueIds.map((id) => {
      const a = getAgent(id);
      if (!a) throw new Error("所选助手不存在");
      return a;
    });
    const first = agents[0];
    const id = uid();
    const t = now();
    const title = input.title?.trim().slice(0, 60) || agents.slice(0, 3).map(a => a.name).join(" · ").slice(0, 60);
    const groupGoal = (input.groupGoal ?? "").trim();
    if (groupGoal.length > MAX_GOAL) throw new Error(planError("plan.needGoal"));
    db()
      .prepare(
        "INSERT INTO conversations(id,workspace_id,kind,agent_id,agent_revision,snapshot,title,group_goal,is_open,position,created_at,updated_at) VALUES(?,?,'group',?,?,?,?,?,1,?,?,?)"
      )
      .run(id, defaultWorkspaceId(), first.id, first.revision, JSON.stringify(agentConfigOf(first)), title, groupGoal, nextPos(), t, t);
    const ins = db().prepare("INSERT INTO conversation_participants(conversation_id,agent_id,agent_revision,snapshot,position) VALUES(?,?,?,?,?)");
    agents.forEach((a, pos) => {
      ins.run(id, a.id, a.revision, JSON.stringify(agentConfigOf(a)), pos);
    });
    if (input.steps !== undefined) savePlan(id, groupGoal, input.steps, uniqueIds);
    return getConversation(id)!;
  });
}
export function updateConversation(
  id: string,
  patch: { title?: string; isOpen?: boolean; applyLatestAgent?: boolean; groupGoal?: string; participantAgentIds?: string[];
    steps?: TeamStep[] | null; planId?: string | null; restart?: boolean }
) {
  return tx(() => {
    const c = getConversation(id);
    if (!c) throw new Error("会话不存在");
    if (patch.title !== undefined) db().prepare("UPDATE conversations SET title=? WHERE id=?").run(patch.title, id);
    if (patch.steps !== undefined || (c.teamPlan && patch.groupGoal !== undefined)) {
      if (c.kind !== "group" || hasActiveRun(id) || (c.teamPlan?.id ?? null) !== patch.planId) throw new Error(planError("plan.changed"));
      const goal = patch.groupGoal?.trim() ?? c.groupGoal;
      const steps = patch.steps === undefined ? c.teamPlan!.steps : patch.steps;
      savePlan(id, goal, steps, patch.participantAgentIds ?? c.participants.map(p => p.agentId),
        !patch.restart && goal === c.groupGoal ? c.teamPlan : undefined);
    }
    if (patch.groupGoal !== undefined && c.kind === "group") {
      if (patch.groupGoal.trim().length > MAX_GOAL) throw new Error(planError("plan.needGoal"));
      db().prepare("UPDATE conversations SET group_goal=? WHERE id=?").run(patch.groupGoal.trim(), id);
    }
    if (patch.isOpen !== undefined) {
      const pos = patch.isOpen && !c.isOpen ? nextPos() : c.position;
      db().prepare("UPDATE conversations SET is_open=?, position=? WHERE id=?").run(patch.isOpen ? 1 : 0, pos, id);
    }
    if (patch.participantAgentIds !== undefined && c.kind === "group") {
      if (hasActiveRun(id)) throw new Error("这个群聊正在推进发言，完成或暂停后再调整成员");
      const uniqueIds = [...new Set(patch.participantAgentIds.filter(Boolean))];
      if (patch.steps === undefined && c.teamPlan?.steps.some(s => !uniqueIds.includes(s.agentId))) {
        throw new Error(planError("plan.missing"));
      }
      if (uniqueIds.length < 2) throw new Error("协作群聊至少保留 2 位成员");
      const existing = new Map(c.participants.map((p) => [p.agentId, p]));
      const nextList = uniqueIds.map((aid, pos) => {
        const prev = existing.get(aid);
        if (prev) return { ...prev, position: pos };
        const a = getAgent(aid);
        if (!a) throw new Error("所选助手不存在");
        return { agentId: a.id, agentRevision: a.revision, snapshot: agentConfigOf(a), position: pos };
      });
      db().prepare("DELETE FROM conversation_participants WHERE conversation_id=?").run(id);
      const ins = db().prepare("INSERT INTO conversation_participants(conversation_id,agent_id,agent_revision,snapshot,position) VALUES(?,?,?,?,?)");
      for (const p of nextList) ins.run(id, p.agentId, p.agentRevision, JSON.stringify(p.snapshot), p.position);
      const head = nextList[0];
      db().prepare("UPDATE conversations SET agent_id=?, agent_revision=?, snapshot=? WHERE id=?").run(head.agentId, head.agentRevision, JSON.stringify(head.snapshot), id);
    }
    if (patch.applyLatestAgent) {
      if (hasActiveRun(id)) throw new Error("这个对话正在生成回答，完成或停止后再应用新设定");
      if (c.kind === "group") {
        const parts = listParticipants(id);
        for (const p of parts) {
          const a = getAgent(p.agentId);
          if (a) {
            db()
              .prepare("UPDATE conversation_participants SET agent_revision=?, snapshot=? WHERE conversation_id=? AND agent_id=?")
              .run(a.revision, JSON.stringify(agentConfigOf(a)), id, p.agentId);
          }
        }
        const head = listParticipants(id)[0];
        if (head) db().prepare("UPDATE conversations SET agent_id=?, agent_revision=?, snapshot=? WHERE id=?").run(head.agentId, head.agentRevision, JSON.stringify(head.snapshot), id);
      } else {
        const a = getAgent(c.agentId);
        if (a) db().prepare("UPDATE conversations SET agent_revision=?, snapshot=? WHERE id=?").run(a.revision, JSON.stringify(agentConfigOf(a)), id);
      }
    }
    return getConversation(id)!;
  });
}
export function deleteConversation(id: string) {
  db().prepare("DELETE FROM conversations WHERE id=?").run(id);
  scrubWal();
}
function touchConversation(id: string) {
  db().prepare("UPDATE conversations SET updated_at=? WHERE id=?").run(now(), id);
}

// ---------- messages ----------
const toMsg = (r: Row): Message => ({
  id: String(r.id),
  conversationId: String(r.conversation_id),
  sequence: Number(r.sequence),
  role: r.role as Message["role"],
  content: String(r.content),
  status: r.status as Message["status"],
  runId: (r.run_id as string) ?? null,
  meta: j<MessageMeta>(r.meta, {}),
  createdAt: String(r.created_at),
});
export function listMessages(conversationId: string): Message[] {
  return (db().prepare("SELECT * FROM messages WHERE conversation_id=? ORDER BY sequence").all(conversationId) as Row[]).map(toMsg);
}
export function getMessage(id: string): Message | null {
  const r = db().prepare("SELECT * FROM messages WHERE id=?").get(id) as Row | undefined;
  return r ? toMsg(r) : null;
}
export function insertMessage(m: Omit<Message, "id" | "sequence" | "createdAt">): Message {
  const id = uid();
  const seq = Number(
    (db().prepare("SELECT COALESCE(MAX(sequence),0)+1 AS s FROM messages WHERE conversation_id=?").get(m.conversationId) as Row).s
  );
  db()
    .prepare("INSERT INTO messages(id,conversation_id,sequence,role,content,status,run_id,meta,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(id, m.conversationId, seq, m.role, m.content, m.status, m.runId, JSON.stringify(m.meta), now());
  touchConversation(m.conversationId);
  return getMessage(id)!;
}
export function updateMessage(id: string, patch: { content?: string; status?: Message["status"]; meta?: MessageMeta }) {
  const cur = getMessage(id);
  if (!cur) return;
  db()
    .prepare("UPDATE messages SET content=?, status=?, meta=? WHERE id=?")
    .run(patch.content ?? cur.content, patch.status ?? cur.status, JSON.stringify(patch.meta ?? cur.meta), id);
}

// ---------- handoffs ----------
export function deliverHandoff(input: {
  idempotencyKey: string;
  sourceConversationId: string;
  /** 投递到已有会话，或在同一事务中新建目标会话（二选一） */
  targetConversationId?: string;
  newTab?: { agentId: string; title?: string };
  sourceMessageIds: string[];
  task: string;
  content: string;
}): { handoffId: string; messageId: string; targetConversationId: string; duplicate: boolean } {
  return tx(() => {
    // 幂等：同一键重试直接返回原结果（含原目标会话），不再新建
    const existing = db().prepare("SELECT id, target_conversation_id FROM handoffs WHERE idempotency_key=?").get(input.idempotencyKey) as Row | undefined;
    if (existing) {
      const m = db()
        .prepare("SELECT id FROM messages WHERE role='handoff' AND json_extract(meta,'$.handoff.handoffId')=?")
        .get(String(existing.id)) as Row | undefined;
      return { handoffId: String(existing.id), messageId: String(m?.id ?? ""), targetConversationId: String(existing.target_conversation_id), duplicate: true };
    }
    const src = getConversation(input.sourceConversationId);
    if (!src) throw new Error("源会话不存在");
    if (!input.content.trim()) throw new Error("交接内容为空");
    let dst: Conversation | null;
    if (input.targetConversationId) dst = getConversation(input.targetConversationId);
    else if (input.newTab) {
      const a = getAgent(input.newTab.agentId);
      if (!a) throw new Error("请选择 Agent");
      // 校验全部通过后才创建；任何后续失败随事务回滚，不留空会话
      dst = createConversation(a.id, input.newTab.title?.trim().slice(0, 60) || a.name);
    } else throw new Error("请选择目标 Tab");
    if (!dst) throw new Error("目标会话不存在");
    if (src.id === dst.id) throw new Error("不能交接给自己");
    if (src.workspaceId !== dst.workspaceId) throw new Error("MVP 只支持同一工作空间内交接");
    const id = uid();
    db()
      .prepare(
        "INSERT INTO handoffs(id,idempotency_key,source_conversation_id,target_conversation_id,source_message_ids,task,content,created_at) VALUES(?,?,?,?,?,?,?,?)"
      )
      .run(id, input.idempotencyKey, src.id, dst.id, JSON.stringify(input.sourceMessageIds), input.task, input.content, now());
    const sourceAgentName =
      src.kind === "group" && src.participants.length
        ? `群聊（${src.participants.map((p) => p.snapshot.name).join("、")}）`
        : src.snapshot.name;
    // 不可变快照：内容复制进目标会话，后续源消息修改不影响已投递资料
    const msg = insertMessage({
      conversationId: dst.id,
      role: "handoff",
      content: input.content,
      status: "complete",
      runId: null,
      meta: {
        handoff: { handoffId: id, sourceConversationId: src.id, sourceTitle: src.title, sourceAgentName, task: input.task },
      },
    });
    return { handoffId: id, messageId: msg.id, targetConversationId: dst.id, duplicate: false };
  });
}

// ---------- memories ----------
const toMem = (r: Row): Memory => ({
  id: String(r.id),
  scope: r.scope as Memory["scope"],
  workspaceId: String(r.workspace_id),
  agentId: (r.agent_id as string) ?? null,
  content: String(r.content),
  sourceMessageId: (r.source_message_id as string) ?? null,
  pinned: Number(r.pinned) === 1,
  createdAt: String(r.created_at),
  origin: r.origin === "auto" ? "auto" : "user",
  ...(Number(r.deleted) === 2 ? { blocked: true } : {}),
  ...(r.src_conversation_id ? { source: { conversationId: String(r.src_conversation_id), title: String(r.src_title), hasSummary: Number(r.src_has_summary) === 1 } } : {}),
});
/** 作用域过滤先于检索：agent 记忆 = workspace + agent；workspace 记忆 = 同 workspace */
const SCOPE = "m.deleted=0 AND m.workspace_id=? AND (m.scope='workspace' OR (m.scope='agent' AND m.agent_id=?))";

/**
 * 记忆库页面：列出工作空间内全部记忆（不用于模型请求；请求仍按作用域过滤）。
 * 附带来源对话（按来源消息查到）以及该对话当前是否有摘要，用于说明删除单条记忆的影响范围。
 * blocked：改为列出“不再记住”名单。
 */
export function listAllMemories(workspaceId: string, q = "", opts: { blocked?: boolean } = {}): Memory[] {
  const term = q.trim();
  const sql = (where: string) =>
    `SELECT m.*, c.id AS src_conversation_id, c.title AS src_title,
       EXISTS(SELECT 1 FROM episodes e WHERE e.conversation_id=c.id AND e.summary<>'') AS src_has_summary
     FROM memories m LEFT JOIN messages s ON s.id=m.source_message_id LEFT JOIN conversations c ON c.id=s.conversation_id
     WHERE m.deleted=${opts.blocked ? 2 : 0} AND m.workspace_id=?${where} ORDER BY m.pinned DESC, m.created_at DESC`;
  const rows = term ? db().prepare(sql(" AND instr(lower(m.content), lower(?)) > 0")).all(workspaceId, term) : db().prepare(sql("")).all(workspaceId);
  return (rows as Row[]).map(toMem);
}
export function listMemories(workspaceId: string, agentId: string): Memory[] {
  return (db().prepare(`SELECT * FROM memories m WHERE ${SCOPE} ORDER BY pinned DESC, created_at DESC`).all(workspaceId, agentId) as Row[]).map(toMem);
}
export function searchMemories(workspaceId: string, agentId: string, q: string): Memory[] {
  const term = q.trim();
  if (!term) return listMemories(workspaceId, agentId);
  if ([...term].length >= 3) {
    const phrase = '"' + term.replace(/"/g, '""') + '"';
    return (
      db()
        .prepare(`SELECT m.* FROM memories_fts f JOIN memories m ON m.id=f.memory_id WHERE memories_fts MATCH ? AND ${SCOPE} ORDER BY m.pinned DESC LIMIT 20`)
        .all(phrase, workspaceId, agentId) as Row[]
    ).map(toMem);
  }
  // trigram 无法匹配 1-2 字短词，回退到字面子串
  return (
    db().prepare(`SELECT * FROM memories m WHERE ${SCOPE} AND instr(m.content, ?) > 0 ORDER BY pinned DESC LIMIT 20`).all(workspaceId, agentId, term) as Row[]
  ).map(toMem);
}
export function getMemoriesByIds(ids: string[], workspaceId: string, agentId: string): Memory[] {
  if (!ids.length) return [];
  return (
    db()
      .prepare(`SELECT * FROM memories m WHERE ${SCOPE} AND m.id IN (${ids.map(() => "?").join(",")})`)
      .all(workspaceId, agentId, ...ids) as Row[]
  ).map(toMem);
}
export function createMemory(m: { scope: Memory["scope"]; workspaceId: string; agentId: string | null; content: string; sourceMessageId?: string | null; origin?: "user" | "auto"; episodeId?: string | null }) {
  if (m.scope === "agent" && !m.agentId) throw new Error("请选择这条记忆属于哪个助手");
  return tx(() => {
    const id = uid();
    db()
      .prepare("INSERT INTO memories(id,scope,workspace_id,agent_id,content,source_message_id,created_at,origin,episode_id) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(id, m.scope, m.workspaceId, m.scope === "agent" ? m.agentId : null, m.content, m.sourceMessageId ?? null, now(), m.origin ?? "user", m.episodeId ?? null);
    db().prepare("INSERT INTO memories_fts(content,memory_id) VALUES(?,?)").run(m.content, id);
    return id;
  });
}
export function updateMemory(id: string, patch: { content?: string; pinned?: boolean }) {
  tx(() => {
    if (patch.content !== undefined) {
      db().prepare("UPDATE memories SET content=? WHERE id=?").run(patch.content, id);
      db().prepare("DELETE FROM memories_fts WHERE memory_id=?").run(id);
      db().prepare("INSERT INTO memories_fts(content,memory_id) VALUES(?,?)").run(patch.content, id);
    }
    if (patch.pinned !== undefined) db().prepare("UPDATE memories SET pinned=? WHERE id=?").run(patch.pinned ? 1 : 0, id);
  });
  if (patch.content !== undefined) scrubWal();
}
/**
 * 删除记忆。memories.deleted 的取值：0 正常；1 已删除（文字已抹去）；2 “不再自动记住”。
 * block：文字留在本机的“不再记住”名单里，只用于整理对话时比对、拦住相同或相近的事实再次被自动记住；
 * 不会被调用，也不会发送给模型。对名单里的条目再次普通删除，就是移出名单并抹去文字。
 */
export function deleteMemory(id: string, opts: { block?: boolean } = {}) {
  tx(() => {
    if (opts.block) db().prepare("UPDATE memories SET deleted=2, pinned=0 WHERE id=? AND deleted=0").run(id);
    else db().prepare("UPDATE memories SET deleted=1, content='' WHERE id=?").run(id);
    db().prepare("DELETE FROM memories_fts WHERE memory_id=?").run(id);
  });
  scrubWal();
}
/** “不再记住”名单中对这位助手生效的条目（它自己的，加上共享的） */
export function listBlockedMemories(workspaceId: string, agentId: string): Memory[] {
  return (
    db().prepare("SELECT * FROM memories m WHERE m.deleted=2 AND m.workspace_id=? AND (m.scope='workspace' OR (m.scope='agent' AND m.agent_id=?)) ORDER BY m.created_at DESC").all(workspaceId, agentId) as Row[]
  ).map(toMem);
}

// ---------- runs ----------
export function findRun(conversationId: string, clientRequestId: string) {
  return db().prepare("SELECT * FROM runs WHERE conversation_id=? AND client_request_id=?").get(conversationId, clientRequestId) as Row | undefined;
}
export function hasActiveRun(conversationId: string) {
  return !!db().prepare("SELECT 1 FROM runs WHERE conversation_id=? AND status='running'").get(conversationId);
}
export function createRun(r: { conversationId: string; clientRequestId: string; model: string; purpose: string; manifest: unknown }) {
  const id = uid();
  db()
    .prepare("INSERT INTO runs(id,conversation_id,client_request_id,status,purpose,model,manifest,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, r.conversationId, r.clientRequestId, "running", r.purpose, r.model, JSON.stringify(r.manifest), now());
  return id;
}
export function finishRun(id: string, status: string, usage: unknown, error: string | null) {
  db().prepare("UPDATE runs SET status=?, usage=?, error=?, finished_at=? WHERE id=?").run(status, JSON.stringify(usage ?? null), error, now(), id);
}
// Multi-speaker parents coordinate the relay. Only their individual turns use a model.
// Use the stored plan, since "group-relay" can also be a user-defined model ID.
const RELAY_PARENT = "purpose='group' AND COALESCE(json_array_length(manifest,'$.speakers'),0)>1";
export function usageSummary() {
  return db()
    .prepare(
      `SELECT model, COUNT(*) AS runs,
       SUM(COALESCE(json_extract(usage,'$.inputTokens'),0)) AS input,
       SUM(COALESCE(json_extract(usage,'$.outputTokens'),0)) AS output,
       SUM(CASE WHEN json_extract(usage,'$.source')='actual' THEN 1 ELSE 0 END) AS actualRuns
       FROM runs WHERE NOT (${RELAY_PARENT}) GROUP BY model ORDER BY runs DESC`
    )
    .all() as { model: string; runs: number; input: number; output: number; actualRuns: number }[];
}
export function recentRuns(limit: number) {
  return db()
    .prepare(
      `SELECT r.id, r.status, r.purpose, r.model, r.error, r.created_at AS createdAt, r.finished_at AS finishedAt,
       json_extract(r.usage,'$.inputTokens') AS input, json_extract(r.usage,'$.outputTokens') AS output, json_extract(r.usage,'$.source') AS source,
       c.title AS conversation,
       CASE WHEN r.purpose='group-turn' THEN json_extract(r.manifest,'$.speaker.name')
            WHEN r.purpose='group' AND json_array_length(r.manifest,'$.speakers')=1 THEN json_extract(r.manifest,'$.speakers[0]')
            WHEN r.purpose!='group' THEN json_extract(c.snapshot,'$.name')
       END AS assistant
       FROM runs r LEFT JOIN conversations c ON c.id=r.conversation_id
       WHERE NOT (${RELAY_PARENT} AND r.status='complete')
       ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`
    )
    .all(limit) as Record<string, string | number | null>[];
}

/** 删除连接前的引用检查：当前助手、所有会话与群聊成员快照（含已删除助手的历史会话）、进行中的请求 */
export function providerReferences(providerId: string) {
  const agents = listAgents().filter((a) => a.providerId === providerId).map((a) => a.name);
  const convs = db()
    .prepare(
      `SELECT DISTINCT c.id, c.title, c.updated_at FROM conversations c
       LEFT JOIN conversation_participants p ON p.conversation_id=c.id
       WHERE json_extract(c.snapshot,'$.providerId')=? OR json_extract(p.snapshot,'$.providerId')=?
       ORDER BY c.updated_at DESC`
    )
    .all(providerId, providerId)
    .map((r) => ({ id: String((r as Row).id), title: String((r as Row).title) }));
  const running = Number(
    (db()
      .prepare(
        `SELECT COUNT(DISTINCT r.id) AS n FROM runs r
         JOIN conversations c ON c.id=r.conversation_id
         LEFT JOIN conversation_participants p ON p.conversation_id=c.id
         WHERE r.status='running' AND (json_extract(c.snapshot,'$.providerId')=? OR json_extract(p.snapshot,'$.providerId')=?)`
      )
      .get(providerId, providerId) as { n: number }).n
  );
  return { agents, conversations: convs, running };
}

// ---------- chat drafts ----------
export interface StoredDraft {
  text: string;
  memories: Memory[];
  rev: number;
}
/** 读取全部未发送草稿；所选记忆按会话的作用域重新校验，已删除或无权使用的条目被丢弃 */
export function listDrafts(): Record<string, StoredDraft> {
  const rows = db().prepare("SELECT d.conversation_id, d.text, d.memory_ids, d.rev FROM chat_drafts d JOIN conversations c ON c.id=d.conversation_id").all() as Row[];
  const out: Record<string, StoredDraft> = {};
  for (const r of rows) {
    const conv = getConversation(String(r.conversation_id));
    if (!conv) continue;
    const ids = j<string[]>(r.memory_ids, []).filter((x) => typeof x === "string");
    const allowed = getMemoriesByIds(ids, conv.workspaceId, conv.agentId);
    const memories = ids.map((id) => allowed.find((m) => m.id === id)).filter((m): m is Memory => !!m);
    if (!String(r.text) && memories.length === 0) continue; // 空占位：只用于记住 rev
    out[conv.id] = { text: String(r.text), memories, rev: Number(r.rev) };
  }
  return out;
}
/** 保存草稿：只接受比已存版本更新的 rev（防止乱序请求用旧内容覆盖新内容）；空草稿删除 */
export function putDraft(conversationId: string, d: { text: string; memoryIds: string[]; rev: number }): { saved: boolean } {
  if (!getConversation(conversationId)) throw new Error("会话不存在");
  return tx(() => {
    const cur = db().prepare("SELECT rev FROM chat_drafts WHERE conversation_id=?").get(conversationId) as Row | undefined;
    if (cur && Number(cur.rev) >= d.rev) return { saved: false };
    if (!d.text && d.memoryIds.length === 0) {
      // 空草稿：保留一条最小记录以记住 rev，避免更早的请求晚到后把旧内容写回
      db().prepare("INSERT INTO chat_drafts(conversation_id,text,memory_ids,rev,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(conversation_id) DO UPDATE SET text='', memory_ids='[]', rev=excluded.rev, updated_at=excluded.updated_at").run(conversationId, "", "[]", d.rev, now());
      return { saved: true };
    }
    db()
      .prepare("INSERT INTO chat_drafts(conversation_id,text,memory_ids,rev,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(conversation_id) DO UPDATE SET text=excluded.text, memory_ids=excluded.memory_ids, rev=excluded.rev, updated_at=excluded.updated_at")
      .run(conversationId, d.text, JSON.stringify(d.memoryIds), d.rev, now());
    return { saved: true };
  });
}

// ---------- memory chain (episodes) ----------
import type { Episode } from "@/core/memory-chain";
const toEpisode = (r: Row): Episode => ({
  id: String(r.id), conversationId: String(r.conversation_id), seqTo: Number(r.seq_to), summary: String(r.summary),
  prevId: (r.prev_id as string) ?? null, createdAt: String(r.created_at),
});
export function latestEpisode(conversationId: string): Episode | null {
  const r = db().prepare("SELECT * FROM episodes WHERE conversation_id=? ORDER BY seq_to DESC, created_at DESC LIMIT 1").get(conversationId) as Row | undefined;
  return r ? toEpisode(r) : null;
}
export function listEpisodes(conversationId: string): Episode[] {
  return (db().prepare("SELECT * FROM episodes WHERE conversation_id=? ORDER BY seq_to").all(conversationId) as Row[]).map(toEpisode);
}
/**
 * 写入新的一段摘要与自动抽取的记忆（同一事务）。只接受比当前最新摘要覆盖更多的内容，避免并发写入倒退。
 * expectedPrevId：整理开始时看到的最新一段；整理期间用户修改或清除了摘要（最新一段已换）时放弃本次结果，
 * 否则刚清除的内容会随旧摘要一起写回来。
 */
export function appendEpisode(e: { conversationId: string; seqTo: number; summary: string; model: string; expectedPrevId?: string | null; facts: { content: string; agentId: string; workspaceId: string; sourceMessageId: string | null }[] }): Episode | null {
  return tx(() => {
    const prev = latestEpisode(e.conversationId);
    if (e.expectedPrevId !== undefined && (prev?.id ?? null) !== e.expectedPrevId) return null;
    if (prev && prev.seqTo >= e.seqTo) return null;
    const id = uid();
    db().prepare("INSERT INTO episodes(id,conversation_id,seq_to,summary,prev_id,model,created_at) VALUES(?,?,?,?,?,?,?)").run(id, e.conversationId, e.seqTo, e.summary, prev?.id ?? null, e.model, now());
    for (const f of e.facts) {
      const mid = uid();
      db()
        .prepare("INSERT INTO memories(id,scope,workspace_id,agent_id,content,source_message_id,created_at,origin,episode_id) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(mid, "agent", f.workspaceId, f.agentId, f.content, f.sourceMessageId, now(), "auto", id);
      db().prepare("INSERT INTO memories_fts(content,memory_id) VALUES(?,?)").run(f.content, mid);
    }
    return latestEpisode(e.conversationId);
  });
}
/**
 * 用户管理当前对话的摘要（聊天原文不受影响）。
 * - 传入文字：用改后的文字替换整条摘要链；之前各段已被它取代，一并删除，覆盖范围不变。
 * - 传入 null：清除。删除全部摘要文字，只留一条空摘要记录覆盖范围，这部分消息之后不会被自动重新整理。
 * 两种操作都会换掉最新一段的 ID，进行中的后台整理结果因此作废（见 appendEpisode 的 expectedPrevId）。
 * opts.expectedLatestId：从原文重新整理时使用——整理期间摘要被用户改过或清除（最新一段已换）则不替换，返回 null。
 */
export function replaceSummary(conversationId: string, summary: string | null, opts: { expectedLatestId?: string; model?: string } = {}): Episode | null {
  const saved = tx(() => {
    const prev = latestEpisode(conversationId);
    if (!prev) return null;
    if (opts.expectedLatestId !== undefined && prev.id !== opts.expectedLatestId) return null;
    if (summary === null && !prev.summary) return prev; // 已经清除过
    db().prepare("DELETE FROM episodes WHERE conversation_id=?").run(conversationId);
    db()
      .prepare("INSERT INTO episodes(id,conversation_id,seq_to,summary,prev_id,model,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(uid(), conversationId, prev.seqTo, summary ?? "", null, opts.model ?? (summary === null ? "cleared" : "user-edit"), now());
    return latestEpisode(conversationId);
  });
  scrubWal();
  return saved;
}
/** 记录后台整理调用的用量（不占用会话的“生成中”状态） */
export function recordBackgroundRun(r: { conversationId: string; model: string; purpose: string; status: string; usage: unknown; error: string | null; manifest?: unknown }) {
  const id = uid();
  db()
    .prepare("INSERT INTO runs(id,conversation_id,client_request_id,status,purpose,model,usage,error,manifest,created_at,finished_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, r.conversationId, `${r.purpose}-${id}`, r.status, r.purpose, r.model, JSON.stringify(r.usage ?? null), r.error, JSON.stringify(r.manifest ?? []), now(), now());
  return id;
}

// ---------- utility model & tools settings ----------
export function getUtilityModelId(): string | null {
  const v = getSetting("utilityModelConfigId");
  return v && getModel(v) ? v : null;
}
export function setUtilityModelId(modelConfigId: string | null) {
  if (!modelConfigId) {
    setSetting("utilityModelConfigId", "");
    return;
  }
  const m = getModel(modelConfigId);
  if (!m) throw new Error("所选辅助模型不存在");
  if (!m.enabled) throw new Error("所选辅助模型已停用，请先启用");
  setSetting("utilityModelConfigId", m.id);
}

export function getToolsSettings(): ToolsSettings {
  const raw = getSetting("toolsSettings");
  if (!raw) return normalizeToolsSettings(null);
  try {
    return normalizeToolsSettings(JSON.parse(raw));
  } catch {
    return normalizeToolsSettings(null);
  }
}
export function setToolsSettings(next: ToolsSettings): ToolsSettings {
  const clean = normalizeToolsSettings(next);
  setSetting("toolsSettings", JSON.stringify(clean));
  return clean;
}

// ---------- group templates ----------
const toGroupTemplate = (r: Row): GroupTemplate => ({
  steps: j<TeamStep[] | undefined>(r.plan_steps, undefined),
  id: String(r.id),
  name: String(r.name),
  goal: String(r.goal ?? ""),
  agentIds: j<string[]>(r.agent_ids, []).filter((x) => typeof x === "string"),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});
export function listGroupTemplates(): GroupTemplate[] {
  return (db().prepare("SELECT * FROM group_templates ORDER BY updated_at DESC").all() as Row[]).map(toGroupTemplate);
}
export function getGroupTemplate(id: string): GroupTemplate | null {
  const r = db().prepare("SELECT * FROM group_templates WHERE id=?").get(id) as Row | undefined;
  return r ? toGroupTemplate(r) : null;
}
export function saveGroupTemplate(id: string | null, input: { name: string; goal?: string; agentIds: string[]; steps?: TeamStep[] }): GroupTemplate {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error("请填写小组模板名称");
  const agentIds = [...new Set(input.agentIds.filter((aid) => !!getAgent(aid)))];
  if (agentIds.length < 2) throw new Error("小组模板至少需要 2 位有效助手");
  const goal = (input.goal ?? "").trim();
  if (goal.length > MAX_GOAL) throw new Error(planError("plan.needGoal"));
  const steps = input.steps === undefined ? null : JSON.stringify(checkedSteps(goal, input.steps, agentIds));
  const t = now();
  if (!id) {
    id = uid();
    db()
      .prepare("INSERT INTO group_templates(id,name,goal,agent_ids,plan_steps,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(id, name, goal, JSON.stringify(agentIds), steps, t, t);
  } else {
    if (!getGroupTemplate(id)) throw new Error("小组模板不存在");
    db()
      .prepare("UPDATE group_templates SET name=?, goal=?, agent_ids=?, plan_steps=?, updated_at=? WHERE id=?")
      .run(name, goal, JSON.stringify(agentIds), steps, t, id);
  }
  return getGroupTemplate(id)!;
}
export function deleteGroupTemplate(id: string) {
  db().prepare("DELETE FROM group_templates WHERE id=?").run(id);
}

// ---------- MCP servers ----------
const toMcp = (r: Row): McpServerConfig => ({
  id: String(r.id),
  name: String(r.name),
  transport: r.transport === "stdio" ? "stdio" : "http",
  url: String(r.url ?? ""),
  command: String(r.command ?? ""),
  args: j<string[]>(r.args, []).filter((x) => typeof x === "string"),
  enabled: Number(r.enabled) === 1,
  tools: j<McpToolInfo[]>(r.tools, []),
  lastError: (r.last_error as string) ?? null,
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});
export function listMcpServers(): McpServerConfig[] {
  return (db().prepare("SELECT * FROM mcp_servers ORDER BY created_at").all() as Row[]).map(toMcp);
}
export function getMcpServer(id: string): McpServerConfig | null {
  const r = db().prepare("SELECT * FROM mcp_servers WHERE id=?").get(id) as Row | undefined;
  return r ? toMcp(r) : null;
}
export function saveMcpServer(
  id: string | null,
  input: { name: string; transport: "http" | "stdio"; url?: string; command?: string; args?: string[]; enabled?: boolean }
): McpServerConfig {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error("请填写插件名称");
  const transport = input.transport === "stdio" ? "stdio" : "http";
  let url = "";
  let command = "";
  let args: string[] = [];
  if (transport === "http") {
    const raw = (input.url ?? "").trim();
    if (!raw) throw new Error("请填写 MCP 服务地址（HTTP/HTTPS）");
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new Error("MCP 服务地址无效");
    }
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("远程 MCP 地址需要 HTTPS；HTTP 仅允许本机地址");
    url = u.toString().replace(/\/$/, "");
  } else {
    command = (input.command ?? "").trim();
    if (!command) throw new Error("请填写本地启动命令（如 npx / node / python）");
    args = Array.isArray(input.args) ? input.args.map((a) => String(a).trim()).filter(Boolean) : [];
  }
  const t = now();
  if (!id) {
    id = uid();
    db()
      .prepare("INSERT INTO mcp_servers(id,name,transport,url,command,args,enabled,tools,last_error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'[]',NULL,?,?)")
      .run(id, name, transport, url, command, JSON.stringify(args), input.enabled === false ? 0 : 1, t, t);
  } else {
    const cur = getMcpServer(id);
    if (!cur) throw new Error("MCP 插件不存在");
    db()
      .prepare("UPDATE mcp_servers SET name=?, transport=?, url=?, command=?, args=?, enabled=?, updated_at=? WHERE id=?")
      .run(name, transport, url, command, JSON.stringify(args), (input.enabled ?? cur.enabled) ? 1 : 0, t, id);
  }
  return getMcpServer(id)!;
}
export function updateMcpServerTools(id: string, tools: McpToolInfo[], lastError: string | null): McpServerConfig | null {
  if (!getMcpServer(id)) return null;
  db().prepare("UPDATE mcp_servers SET tools=?, last_error=?, updated_at=? WHERE id=?").run(JSON.stringify(tools), lastError, now(), id);
  return getMcpServer(id);
}
export function deleteMcpServer(id: string) {
  db().prepare("DELETE FROM mcp_servers WHERE id=?").run(id);
}
