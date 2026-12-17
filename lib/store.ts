"use client";
import { create } from "zustand";
import type { Agent, Conversation, GroupTemplate, McpServerConfig, Memory, Message, ModelConfig, Persona, PersonaTemplate, ProviderConnection, ProviderKind, ToolsSettings } from "@/core/types";
import { DEFAULT_LOCALE, localeInfo, normalizeLocale, t, type Locale } from "@/core/i18n";
import { DEFAULT_INPUT_BUDGET } from "@/core/context";
import { DEFAULT_TOOLS_SETTINGS } from "@/core/tools";
import { api, rid } from "./api";

export interface Draft {
  text: string;
  memories: Memory[];
}

export const POLL_MS = 700;
/** 恢复轮询失败后的退避上限 */
export const POLL_MAX_MS = 10_000;
const retryMsg = (locale: Locale) => t(locale, "store.retryMsg");
const recoverMsg = (locale: Locale) => t(locale, "store.recoverMsg");
const isRecoveryError = (msg: string | undefined, locale: Locale) =>
  msg === retryMsg(locale) || msg === recoverMsg(locale);
function initialLocale(): Locale {
  if (typeof localStorage === "undefined") return DEFAULT_LOCALE;
  return normalizeLocale(localStorage.getItem("aw.locale"));
}
function applyDocumentLang(locale: Locale) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = localeInfo(locale).htmlLang;
  }
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem("aw.locale", locale);
    } catch {}
  }
}
// 当前页面正在直接接收流的会话 → 助手消息 ID（用于合并服务端快照时保留本地流内容）
const liveAssistant = new Map<string, string>();
const pollers = new Set<string>();

/** 按 ID 合并，避免流事件与重新加载产生重复消息 */
function upsert(list: Message[], items: Message[]): Message[] {
  const out = [...list];
  for (const m of items) {
    const i = out.findIndex((x) => x.id === m.id);
    if (i >= 0) out[i] = m;
    else out.push(m);
  }
  return out.sort((a, b) => a.sequence - b.sequence);
}

function mergeDraft(old: Draft, cur: Draft | undefined): Draft {
  if (!cur || (!cur.text.trim() && !cur.memories.length)) return old;
  const memories = [...old.memories, ...cur.memories.filter((m) => !old.memories.some((o) => o.id === m.id))];
  return { text: cur.text.trim() ? `${old.text}

${cur.text}` : old.text, memories };
}

export type Presets = Record<ProviderKind, { label: string; baseUrl: string; needsKey: boolean; modelHint: string }>;

export type View = "chat" | "assistants" | "models" | "tools" | "memory" | "settings";
export interface OnboardingDraft {
  providerId?: string;
  modelConfigId?: string;
  assistantId?: string;
  step?: number;
}

interface Bootstrap {
  locale?: Locale;
  onboarded: boolean;
  onboardingDraft: OnboardingDraft | null;
  inputBudget: number;
  workspaceId: string;
  providers: ProviderConnection[];
  models: ModelConfig[];
  personas: Persona[];
  personaTemplates: PersonaTemplate[];
  agents: Agent[];
  conversations: Conversation[];
  groupTemplates: GroupTemplate[];
  utilityModelConfigId: string | null;
  toolsSettings: ToolsSettings;
  mcpServers: McpServerConfig[];
  vaultAvailable: boolean;
  presets: Presets;
}

interface State {
  ready: boolean;
  locale: Locale;
  setLocale(locale: Locale): Promise<void>;
  onboarded: boolean;
  onboardingDraft: OnboardingDraft | null;
  inputBudget: number;
  workspaceId: string;
  presets: Presets | null;
  providers: ProviderConnection[];
  models: ModelConfig[];
  personas: Persona[];
  personaTemplates: PersonaTemplate[];
  agents: Agent[];
  groupTemplates: GroupTemplate[];
  utilityModelConfigId: string | null;
  toolsSettings: ToolsSettings;
  mcpServers: McpServerConfig[];
  vaultAvailable: boolean;
  /** 左侧导航当前页面 */
  view: View;
  setView(v: View): void;
  conversations: Conversation[];
  activeId: string | null;
  messages: Record<string, Message[]>;
  /** 每个会话独立的运行状态：切换 Tab 不影响 */
  running: Record<string, string | undefined>;
  /** 群聊多轮推进的实时进度（第几步、当前发言成员） */
  relayProgress: Record<string, { step: number; total: number; speakerName: string; speakerColor: string } | undefined>;
  errors: Record<string, string | undefined>;
  toast: string | null;
  /** 正在显示“此对话的长期记忆”面板的会话（查看与管理摘要）；从记忆库跳转过来时也用它直接打开 */
  memoryPanelFor: string | null;
  setMemoryPanel(conversationId: string | null): void;

  load(): Promise<void>;
  refresh(): Promise<void>;
  setActive(id: string | null): void;
  loadMessages(id: string): Promise<void>;
  openTab(c: Conversation): void;
  closeTab(id: string): Promise<void>;
  /** 每个会话独立的输入草稿与已选记忆 */
  drafts: Record<string, Draft | undefined>;
  setDraft(conversationId: string, patch: Partial<Draft>): void;
  /** keepDraft：内容不是来自输入框（例如交接任务），发送时不移动、不清理输入框草稿 */
  send(conversationId: string, content: string, memoryIds?: string[], opts?: { keepDraft?: boolean; speakerAgentIds?: string[] }): Promise<void>;
  /** 群聊推进：点名某位成员发言，或按顺序推进 1–3 轮讨论 */
  runGroupTurn(conversationId: string, opts: { speakerAgentIds?: string[]; rounds?: number; instruction?: string; plan?: import("@/core/types").PlanRequest }): Promise<void>;
  stop(conversationId: string): Promise<void>;
  showToast(t: string): void;
}

export const useStore = create<State>((set, get) => {
  /**
   * 恢复轮询：只要会话仍标记为运行中就继续；请求失败按指数退避（上限 POLL_MAX_MS），
   * 服务恢复后由 loadMessages 收敛到终态并停止。
   */
  function schedulePoll(id: string, failures: number) {
    if (pollers.has(id)) return;
    pollers.add(id);
    const delay = Math.min(POLL_MS * 2 ** failures, POLL_MAX_MS);
    setTimeout(async () => {
      pollers.delete(id);
      if (!get().running[id] || liveAssistant.has(id)) return;
      try {
        await get().loadMessages(id);
      } catch {
        if (!get().running[id]) return;
        if (failures + 1 >= 2) set((s) => ({ errors: { ...s.errors, [id]: retryMsg(s.locale) } }));
        schedulePoll(id, failures + 1);
      }
    }, delay);
  }

  return {
  ready: false,
  locale: initialLocale(),
  async setLocale(locale) {
    const next = normalizeLocale(locale);
    set({ locale: next });
    applyDocumentLang(next);
    await api("/api/settings", { method: "POST", body: { locale: next } }).catch(() => {});
  },
  onboarded: false,
  onboardingDraft: null,
  inputBudget: DEFAULT_INPUT_BUDGET,
  workspaceId: "",
  presets: null,
  providers: [],
  models: [],
  personas: [],
  personaTemplates: [],
  agents: [],
  groupTemplates: [],
  utilityModelConfigId: null,
  toolsSettings: DEFAULT_TOOLS_SETTINGS,
  mcpServers: [],
  vaultAvailable: false,
  view: "chat",
  setView(v) {
    set({ view: v });
  },
  conversations: [],
  activeId: null,
  messages: {},
  running: {},
  relayProgress: {},
  errors: {},
  toast: null,
  memoryPanelFor: null,
  setMemoryPanel(conversationId) {
    set({ memoryPanelFor: conversationId });
  },
  drafts: {},

  setDraft(id, patch) {
    set((s) => {
      const cur = s.drafts[id] ?? { text: "", memories: [] };
      return { drafts: { ...s.drafts, [id]: { ...cur, ...patch } } };
    });
  },

  async load() {
    const b = await api<Bootstrap>("/api/bootstrap");
    const open = b.conversations.filter((c) => c.isOpen).sort((a, b) => a.position - b.position);
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("aw.activeTab") : null;
    const locale = normalizeLocale(b.locale);
    applyDocumentLang(locale);
    set({
      ready: true, locale, inputBudget: b.inputBudget ?? DEFAULT_INPUT_BUDGET, onboarded: b.onboarded, onboardingDraft: b.onboardingDraft, workspaceId: b.workspaceId, presets: b.presets,
      providers: b.providers, models: b.models, personas: b.personas, personaTemplates: b.personaTemplates,
      agents: b.agents, conversations: b.conversations,
      groupTemplates: b.groupTemplates ?? [],
      utilityModelConfigId: b.utilityModelConfigId ?? null,
      toolsSettings: b.toolsSettings ?? DEFAULT_TOOLS_SETTINGS,
      mcpServers: b.mcpServers ?? [],
      vaultAvailable: !!b.vaultAvailable,
      activeId: open.find((c) => c.id === saved)?.id ?? open[0]?.id ?? null,
    });
    await hydrateDrafts();
  },
  async refresh() {
    const b = await api<Bootstrap>("/api/bootstrap");
    const locale = normalizeLocale(b.locale);
    applyDocumentLang(locale);
    set({
      locale, onboarded: b.onboarded, onboardingDraft: b.onboardingDraft, providers: b.providers, models: b.models,
      personas: b.personas, personaTemplates: b.personaTemplates, agents: b.agents, conversations: b.conversations,
      groupTemplates: b.groupTemplates ?? [],
      utilityModelConfigId: b.utilityModelConfigId ?? null,
      toolsSettings: b.toolsSettings ?? DEFAULT_TOOLS_SETTINGS,
      mcpServers: b.mcpServers ?? [],
      vaultAvailable: !!b.vaultAvailable,
    });
  },
  setActive(id) {
    set({ activeId: id });
    if (id) localStorage.setItem("aw.activeTab", id);
  },
  async loadMessages(id) {
    const r = await api<{ messages: Message[]; conversation: Conversation }>(`/api/conversations/${id}`);
    const liveId = liveAssistant.get(id);
    set((s) => {
      const local = s.messages[id] ?? [];
      const merged = r.messages.map((m) => (m.id === liveId ? (local.find((x) => x.id === liveId) ?? m) : m));
      return { messages: { ...s.messages, [id]: merged } };
    });
    // 刷新/断流后恢复：服务端仍在生成，则恢复运行标识并轮询到终态
    const streaming = r.messages.find((m) => m.status === "streaming" && m.runId);
    if (streaming && !liveId) {
      set((s) => ({
        running: { ...s.running, [id]: streaming.runId! },
        errors: isRecoveryError(s.errors[id], s.locale) ? { ...s.errors, [id]: undefined } : s.errors,
      }));
      schedulePoll(id, 0);
    } else if (!streaming && !liveId && get().running[id]) {
      set((s) => ({ running: { ...s.running, [id]: undefined }, errors: { ...s.errors, [id]: undefined } }));
    }
  },
  openTab(c) {
    set((s) => ({ conversations: [c, ...s.conversations.filter((x) => x.id !== c.id)] }));
    get().setActive(c.id);
  },
  async closeTab(id) {
    const c = await api<Conversation>(`/api/conversations/${id}`, { method: "PATCH", body: { isOpen: false } });
    const s = get();
    const open = s.conversations.filter((x) => x.isOpen).sort((a, b) => a.position - b.position);
    const idx = open.findIndex((x) => x.id === id);
    const next = open[idx + 1] ?? open[idx - 1];
    set({ conversations: s.conversations.map((x) => (x.id === id ? c : x)) });
    if (s.activeId === id) get().setActive(next && next.id !== id ? next.id : null);
  },
  async send(conversationId, content, memoryIds = [], opts = {}) {
    if (get().running[conversationId]) return;
    set((s) => ({
      running: { ...s.running, [conversationId]: "pending" },
      relayProgress: { ...s.relayProgress, [conversationId]: undefined },
      errors: { ...s.errors, [conversationId]: undefined },
    }));
    const patch = (fn: (m: Message[]) => Message[]) =>
      set((s) => ({ messages: { ...s.messages, [conversationId]: fn(s.messages[conversationId] ?? []) } }));
    let started = false;
    let finished = false;
    let confirmedRunId: string | undefined;
    // 提交即把草稿移出输入框；之后新写的内容进入新草稿，确认事件不会清除它。失败时再合并恢复。
    const keepDraft = !!opts.keepDraft;
    const submitted = keepDraft ? undefined : get().drafts[conversationId];
    if (!keepDraft) set((s) => ({ drafts: { ...s.drafts, [conversationId]: undefined } }));
    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-aw-client": "1" },
        body: JSON.stringify({
          content,
          clientRequestId: rid(),
          memoryIds,
          ...(opts.speakerAgentIds !== undefined ? { speakerAgentIds: opts.speakerAgentIds } : {}),
        }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? t(get().locale, "store.sendFailed"));
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let assistantId = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          const e = JSON.parse(line);
          if (e.type === "start") {
            started = true;
            confirmedRunId = e.runId;
            assistantId = e.assistantMessage.id;
            liveAssistant.set(conversationId, assistantId);
            set((s) => ({ running: { ...s.running, [conversationId]: e.runId } }));
            patch((m) => upsert(m, [e.userMessage, e.assistantMessage]));
          } else if (e.type === "group_start") {
            started = true;
            confirmedRunId = e.runId || undefined;
            if (e.runId) set((s) => ({ running: { ...s.running, [conversationId]: e.runId } }));
            if (e.userMessage) patch((m) => upsert(m, [e.userMessage]));
          } else if (e.type === "turn_start") {
            assistantId = e.assistantMessage.id;
            liveAssistant.set(conversationId, assistantId);
            set((s) => ({
              relayProgress: {
                ...s.relayProgress,
                [conversationId]: { step: e.step, total: e.total, speakerName: e.speaker.name, speakerColor: e.speaker.color },
              },
            }));
            patch((m) => upsert(m, [e.assistantMessage]));
          } else if (e.type === "delta") {
            const targetId = e.messageId || assistantId;
            patch((m) => m.map((x) => (x.id === targetId ? { ...x, content: x.content + e.text } : x)));
          } else if (e.type === "reasoning") {
            const targetId = e.messageId || assistantId;
            patch((m) => m.map((x) => (x.id === targetId ? { ...x, meta: { ...x.meta, reasoning: (x.meta.reasoning ?? "") + e.text } } : x)));
          } else if (e.type === "tool_update") {
            const targetId = e.messageId || assistantId;
            patch((m) => m.map((x) => (x.id === targetId ? { ...x, meta: { ...x.meta, toolCalls: e.toolCalls } } : x)));
          } else if (e.type === "turn_done") {
            patch((m) => upsert(m, [e.message]));
          } else if (e.type === "done") {
            finished = true;
            patch((m) => upsert(m, [e.message]));
          } else if (e.type === "relay_done") {
            finished = true;
          }
        }
      }
      if (started && confirmedRunId && !finished) throw new Error(recoverMsg(get().locale));
    } catch (e) {
      set((s) => ({ errors: { ...s.errors, [conversationId]: e instanceof Error ? e.message : String(e) } }));
      // 服务端未接收：恢复提交时的草稿，与期间新写的内容合并
      if (!started && !keepDraft) set((s) => ({ drafts: { ...s.drafts, [conversationId]: mergeDraft(submitted ?? { text: content, memories: [] }, s.drafts[conversationId]) } }));
    } finally {
      liveAssistant.delete(conversationId);
      // 服务端已确认的 Run 但没有收到终态：保留运行标识（仍可停止）与恢复提示，交给恢复轮询收敛
      const keepRun = started && confirmedRunId && !finished ? confirmedRunId : undefined;
      set((s) => ({
        running: { ...s.running, [conversationId]: keepRun },
        relayProgress: { ...s.relayProgress, [conversationId]: undefined },
        errors: keepRun ? { ...s.errors, [conversationId]: recoverMsg(s.locale) } : s.errors,
        conversations: s.conversations.map((c) => (c.id === conversationId ? { ...c, updatedAt: new Date().toISOString() } : c)),
      }));
    }
    // 以服务端记录为准：首次恢复查询失败也进入有界退避重试；不重复提交生成请求
    if (started && confirmedRunId && !finished) {
      try {
        await get().loadMessages(conversationId);
      } catch {
        schedulePoll(conversationId, 1);
      }
    }
  },
  async runGroupTurn(conversationId, opts) {
    if (get().running[conversationId]) return;
    set((s) => ({
      running: { ...s.running, [conversationId]: "pending" },
      relayProgress: { ...s.relayProgress, [conversationId]: undefined },
      errors: { ...s.errors, [conversationId]: undefined },
    }));
    const patch = (fn: (m: Message[]) => Message[]) =>
      set((s) => ({ messages: { ...s.messages, [conversationId]: fn(s.messages[conversationId] ?? []) } }));
    let started = false;
    let finished = false;
    let confirmedRunId: string | undefined;
    try {
      const res = await fetch(`/api/conversations/${conversationId}/group-turn`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-aw-client": "1" },
        body: JSON.stringify({ clientRequestId: rid(), ...opts }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? t(get().locale, "store.groupTurnFailed"));
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let assistantId = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          const e = JSON.parse(line);
          if (e.type === "group_start") {
            started = true;
            confirmedRunId = e.runId || undefined;
            if (e.runId) set((s) => ({ running: { ...s.running, [conversationId]: e.runId } }));
          } else if (e.type === "turn_start") {
            assistantId = e.assistantMessage.id;
            liveAssistant.set(conversationId, assistantId);
            set((s) => ({
              relayProgress: {
                ...s.relayProgress,
                [conversationId]: { step: e.step, total: e.total, speakerName: e.speaker.name, speakerColor: e.speaker.color },
              },
            }));
            patch((m) => upsert(m, [e.assistantMessage]));
          } else if (e.type === "delta") {
            const targetId = e.messageId || assistantId;
            patch((m) => m.map((x) => (x.id === targetId ? { ...x, content: x.content + e.text } : x)));
          } else if (e.type === "reasoning") {
            const targetId = e.messageId || assistantId;
            patch((m) => m.map((x) => (x.id === targetId ? { ...x, meta: { ...x.meta, reasoning: (x.meta.reasoning ?? "") + e.text } } : x)));
          } else if (e.type === "tool_update") {
            const targetId = e.messageId || assistantId;
            patch((m) => m.map((x) => (x.id === targetId ? { ...x, meta: { ...x.meta, toolCalls: e.toolCalls } } : x)));
          } else if (e.type === "turn_done") {
            patch((m) => upsert(m, [e.message]));
          } else if (e.type === "relay_done") {
            finished = true;
          }
        }
      }
      if (started && confirmedRunId && !finished) throw new Error(recoverMsg(get().locale));
    } catch (e) {
      set((s) => ({ errors: { ...s.errors, [conversationId]: e instanceof Error ? e.message : String(e) } }));
    } finally {
      liveAssistant.delete(conversationId);
      const keepRun = started && confirmedRunId && !finished ? confirmedRunId : undefined;
      set((s) => ({
        running: { ...s.running, [conversationId]: keepRun },
        relayProgress: { ...s.relayProgress, [conversationId]: undefined },
        errors: keepRun ? { ...s.errors, [conversationId]: recoverMsg(s.locale) } : s.errors,
        conversations: s.conversations.map((c) => (c.id === conversationId ? { ...c, updatedAt: new Date().toISOString() } : c)),
      }));
    }
    if (started && confirmedRunId && !finished) {
      try {
        await get().loadMessages(conversationId);
      } catch {
        schedulePoll(conversationId, 1);
      }
    }
  },
  async stop(conversationId) {
    const runId = get().running[conversationId];
    if (runId && runId !== "pending") await api(`/api/runs/${runId}/cancel`, { method: "POST", body: {} }).catch(() => {});
  },
  showToast(t) {
    set({ toast: t });
    setTimeout(() => get().toast === t && set({ toast: null }), 2600);
  },
};
});


// ---------- 聊天草稿持久化 ----------
// 草稿保存在本地数据库（而不是 localStorage）：桌面版每次启动端口不同，按站点隔离的浏览器存储会丢失。
// 只在浏览器中启用；测试可显式开启。
let persistEnabled = typeof window !== "undefined";
export function setDraftPersistence(on: boolean) {
  persistEnabled = on;
}
export const DRAFT_SAVE_MS = 400;
let revSeq = 0;
/** 单调递增的草稿版本号：同一毫秒内也递增，服务端只接受更新的版本 */
function nextRev() {
  revSeq = (revSeq + 1) % 1000;
  return Date.now() * 1000 + revSeq;
}
const draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
const draftPending = new Map<string, { text: string; memoryIds: string[]; rev: number }>();
let hydrating = false;

const draftInFlight = new Set<Promise<unknown>>();
function sendDraft(id: string, keepalive = false) {
  const body = draftPending.get(id);
  if (!body) return;
  draftPending.delete(id);
  draftTimers.delete(id);
  const p = fetch(`/api/drafts/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-aw-client": "1" },
    body: JSON.stringify(body),
    keepalive,
  })
    .catch(() => {
      // 保存失败不影响输入；下次修改会再次保存
    })
    .finally(() => draftInFlight.delete(p));
  draftInFlight.add(p);
}

/** 立即写出所有待保存草稿（页面隐藏、刷新、关闭时调用）；返回的 Promise 在写入请求都完成后结束 */
export function flushDrafts(): Promise<void> {
  for (const id of [...draftPending.keys()]) {
    const t = draftTimers.get(id);
    if (t) clearTimeout(t);
    sendDraft(id, true);
  }
  return Promise.all([...draftInFlight]).then(() => undefined);
}

async function hydrateDrafts() {
  if (!persistEnabled) return;
  try {
    const saved = await api<Record<string, { text: string; memories: Memory[]; rev: number }>>("/api/drafts");
    hydrating = true;
    useStore.setState((st) => {
      const drafts = { ...st.drafts };
      for (const [id, d] of Object.entries(saved)) if (!drafts[id]) drafts[id] = { text: d.text, memories: d.memories };
      return { drafts };
    });
  } catch {
    // 读取失败时保持当前草稿，不影响使用
  } finally {
    hydrating = false;
  }
}

useStore.subscribe((st, prev) => {
  if (!persistEnabled || hydrating || st.drafts === prev.drafts) return;
  const ids = new Set([...Object.keys(st.drafts), ...Object.keys(prev.drafts)]);
  for (const id of ids) {
    const a = st.drafts[id];
    const b = prev.drafts[id];
    if (a === b) continue;
    draftPending.set(id, { text: a?.text ?? "", memoryIds: (a?.memories ?? []).map((m) => m.id), rev: nextRev() });
    const t = draftTimers.get(id);
    if (t) clearTimeout(t);
    draftTimers.set(id, setTimeout(() => sendDraft(id), DRAFT_SAVE_MS));
  }
});

if (typeof window !== "undefined") {
  // 桌面版退出前由宿主调用：等待未保存的草稿写入完成，再停止本地服务
  (window as unknown as { __awFlushDrafts?: () => Promise<void> }).__awFlushDrafts = flushDrafts;
  window.addEventListener("pagehide", () => void flushDrafts());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushDrafts();
  });
}

// ---------- 未保存的配置编辑（只在内存中） ----------
// 助手、人格、API 连接等编辑页的未保存修改按对象保存：切换对象或页面后返回仍在。
// 只存在内存中（不写 localStorage、数据库或文件），因此 API Key 也不会因此落盘；
// 草稿与正式保存的版本分开，只有点“保存”才生成新版本。
type EditDraftState = { editDrafts: Record<string, unknown> };
export const useEditDrafts = create<EditDraftState & { setEdit(key: string, v: unknown): void }>((set) => ({
  editDrafts: {},
  setEdit(key, v) {
    set((s) => {
      const next = { ...s.editDrafts };
      if (v === undefined) delete next[key];
      else next[key] = v;
      return { editDrafts: next };
    });
  },
}));
