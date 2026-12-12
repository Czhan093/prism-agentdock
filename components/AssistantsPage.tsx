"use client";
import { useEffect, useMemo, useState } from "react";
import { Copy, Loader2, MessageSquarePlus, Plus, Trash2 } from "lucide-react";
import type { Agent, Conversation, Persona } from "@/core/types";
import { api } from "@/lib/api";
import { useEditDrafts, useStore } from "@/lib/store";
import { useEditDraft } from "@/lib/useEditDraft";
import { AssistantFields, PersonaHint, assistantDraftOf, saveAssistant, type AssistantDraft } from "./config";
import { personaLengthError, DEFAULT_PERSONA_KEY } from "@/core/personas";
import { Avatar, Button, Field, Input, Segmented, cx } from "./ui";

export function AssistantsPage() {
  const [tab, setTab] = useState<"assistants" | "personas">("assistants");
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-4 px-6 pt-5 pb-1">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "assistants", label: "助手" },
            { value: "personas", label: "人格模板" },
          ]}
        />
      </div>
      <div key={tab} className="min-h-0 flex-1 animate-fade">
        {tab === "assistants" ? <Assistants /> : <Personas />}
      </div>
    </div>
  );
}

function Assistants() {
  const { agents, models } = useStore();
  const editDrafts = useEditDrafts((st) => st.editDrafts);
  const [selected, setSelected] = useState<string | "new">(agents[0]?.id ?? "new");
  useEffect(() => {
    if (selected !== "new" && !agents.some((a) => a.id === selected)) setSelected(agents[0]?.id ?? "new");
  }, [agents, selected]);
  const agent = agents.find((a) => a.id === selected) ?? null;

  return (
    <div className="flex h-full">
      <aside className="flex w-72 shrink-0 flex-col px-3 pt-4">
        <div className="mb-3 flex items-center justify-between px-2">
          <h2 className="text-[15px] font-semibold tracking-tight">助手</h2>
          <Button variant="quiet" onClick={() => setSelected("new")} disabled={!models.some((m) => m.enabled)}>
            <Plus size={14} /> 新建
          </Button>
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto pb-4">
          {agents.map((a) => {
            const m = models.find((x) => x.id === a.modelConfigId);
            return (
              <button
                key={a.id}
                onClick={() => setSelected(a.id)}
                className={cx("press flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left cursor-pointer", selected === a.id ? "bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "hover:bg-hover/70")}
              >
                <Avatar name={a.name} color={a.color} size={30} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {a.name} <span className="text-xs font-normal text-faint">v{a.revision}</span>
                    {`assistant:${a.id}` in editDrafts && <span className="ml-1.5 text-[11px] font-normal text-amber-600">未保存</span>}
                  </span>
                  <span className="block truncate text-xs text-muted">{m?.displayName ?? a.model}</span>
                </span>
              </button>
            );
          })}
          {selected === "new" && (
            <div className="flex items-center gap-3 rounded-2xl bg-white px-3 py-2.5 text-sm font-medium shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
              <Plus size={14} className="text-muted" /> 新助手
            </div>
          )}
        </div>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-8 pb-24 pt-6">
          <AssistantEditor key={agent?.id ?? "new"} agent={agent} onSaved={(a) => setSelected(a.id)} />
        </div>
      </section>
    </div>
  );
}

function AssistantEditor({ agent, onSaved }: { agent: Agent | null; onSaved: (a: Agent) => void }) {
  const { models, personaTemplates, refresh, showToast, openTab, setView, conversations } = useStore();
  const general = personaTemplates.find((t) => t.key === DEFAULT_PERSONA_KEY)?.text ?? "";
  // 未保存的修改按助手保存在内存中：切换助手或页面后返回仍在；只有“保存”才生成新版本
  const base = useMemo<AssistantDraft>(() => assistantDraftOf(agent, models, general), [agent, models, general]);
  const ed = useEditDraft<AssistantDraft>(`assistant:${agent?.id ?? "new"}`, base);
  const draft = ed.value;
  const setDraft = ed.set;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);
  const usedBy = agent ? conversations.filter((c) => c.agentId === agent.id).length : 0;

  async function save() {
    setBusy(true);
    setErr("");
    try {
      const a = await saveAssistant(draft, agent?.id ?? null);
      ed.clear();
      await refresh();
      showToast(agent ? `已保存为 v${a.revision}` : `已创建「${a.name}」`);
      onSaved(a);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function chat() {
    if (!agent) return;
    const c = await api<Conversation>("/api/conversations", { body: { agentId: agent.id, title: `和 ${agent.name} 的对话` } });
    openTab(c);
    setView("chat");
  }
  async function duplicate() {
    if (!agent) return;
    setBusy(true);
    setErr("");
    try {
      const copyDraft: AssistantDraft = {
        ...draft,
        name: `${draft.name.trim() || agent.name} 副本`.slice(0, 40),
        color: "",
      };
      const created = await saveAssistant(copyDraft, null);
      await refresh();
      showToast(`已复制为「${created.name}」`);
      onSaved(created);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!agent) return;
    if (!armed) return setArmed(true);
    await api(`/api/agents/${agent.id}`, { method: "DELETE" });
    await refresh();
  }

  return (
    <div>
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{agent ? agent.name : "新建助手"}</h1>
          <p className="mt-1 text-sm text-muted">{agent ? `当前版本 v${agent.revision} · ${usedBy} 个会话` : "选择一个模型和一份人格"}</p>
        </div>
        {agent && (
          <div className="flex gap-1">
            <Button variant="ghost" onClick={chat}>
              <MessageSquarePlus size={14} /> 新对话
            </Button>
            <Button variant="ghost" disabled={busy || !draft.modelConfigId} onClick={duplicate} title="复制这个助手的性格与模型设定，快速微调新角色">
              <Copy size={14} /> 复制
            </Button>
            <Button variant="danger" onClick={remove} onMouseLeave={() => setArmed(false)}>
              <Trash2 size={14} /> {armed ? "确认删除？" : "删除"}
            </Button>
          </div>
        )}
      </div>
      {ed.dirty && (
        <div className="-mt-4 mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800 animate-fade">
          <span>有未保存的修改{agent ? "：保存前，新对话仍使用已保存的设定" : ""}。</span>
          <button className="press rounded-full bg-white px-3 py-0.5 font-medium ring-1 ring-amber-300 hover:ring-amber-500 cursor-pointer" onClick={ed.discard}>
            放弃修改
          </button>
        </div>
      )}
      <AssistantFields value={draft} onChange={setDraft} />
      {agent && <p className="mt-6 text-xs text-faint">保存会生成新版本，只影响之后新建的对话；已有对话可在聊天页手动“应用新版”。删除助手不会删除已有对话。</p>}
      {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
      <Button variant="primary" className="mt-6" onClick={save} disabled={busy || (!!agent && !ed.dirty) || !draft.name.trim() || !draft.modelConfigId || !!personaLengthError(draft.persona.text)}>
        {busy && <Loader2 size={15} className="animate-spin" />}
        {agent ? "保存" : "创建助手"}
      </Button>
    </div>
  );
}

function Personas() {
  const { personaTemplates, personas } = useStore();
  const [sel, setSel] = useState<{ kind: "template"; key: string } | { kind: "persona"; id: string } | { kind: "new" }>({ kind: "template", key: personaTemplates[0]?.key ?? "general" });
  const persona = sel.kind === "persona" ? personas.find((p) => p.id === sel.id) ?? null : null;
  const template = sel.kind === "template" ? personaTemplates.find((t) => t.key === sel.key) ?? null : null;
  useEffect(() => {
    if (sel.kind === "persona" && !persona) setSel({ kind: "template", key: DEFAULT_PERSONA_KEY });
  }, [sel, persona]);

  const item = (active: boolean) => cx("press block w-full rounded-2xl px-3 py-2 text-left cursor-pointer", active ? "bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "hover:bg-hover/70");

  return (
    <div className="flex h-full">
      <aside className="w-72 shrink-0 overflow-y-auto px-3 pt-4 pb-6">
        <div className="px-2 pb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-faint">平台默认</div>
        {personaTemplates.map((t) => (
          <button key={t.key} className={item(sel.kind === "template" && sel.key === t.key)} onClick={() => setSel({ kind: "template", key: t.key })}>
            <span className="block text-sm font-medium">{t.name}</span>
            <span className="block truncate text-xs text-muted">{t.summary}</span>
          </button>
        ))}
        <div className="mt-5 flex items-center justify-between px-2 pb-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-faint">我的人格</span>
          <Button variant="quiet" className="h-7" onClick={() => setSel({ kind: "new" })}>
            <Plus size={13} /> 新建
          </Button>
        </div>
        {personas.length === 0 && <p className="px-2 text-xs text-faint">还没有自己的人格。点“新建”从空白开始写，或在“默认”上修改后另存。</p>}
        {personas.map((p) => (
          <button key={p.id} className={item(sel.kind === "persona" && sel.id === p.id)} onClick={() => setSel({ kind: "persona", id: p.id })}>
            <span className="block truncate text-sm font-medium">{p.name}</span>
            <span className="block truncate text-xs text-muted">{p.text.split("\n")[0]}</span>
          </button>
        ))}
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-8 pb-24 pt-6">
          {template && (
            <PersonaForm
              key={`t-${template.key}`}
              draftKey={`persona:template:${template.key}`}
              title={template.name}
              subtitle="平台提供的默认人格，可以直接给助手选用；它本身不能修改，想调整可以另存为自己的人格再编辑。"
              initialName="我的人格"
              initialText={template.text}
              defaultText={template.text}
              templateKey={template.key}
              onSaved={(p) => setSel({ kind: "persona", id: p.id })}
              mode="template"
            />
          )}
          {persona && (
            <PersonaForm
              key={`p-${persona.id}`}
              draftKey={`persona:${persona.id}`}
              title={persona.name}
              subtitle="修改人格只影响之后选择它的助手；已有助手和会话保留各自的副本。"
              initialName={persona.name}
              initialText={persona.text}
              defaultText={personaTemplates.find((t) => t.key === persona.templateKey)?.text ?? persona.text}
              templateKey={persona.templateKey}
              persona={persona}
              onSaved={(p) => setSel({ kind: "persona", id: p.id })}
              mode="persona"
            />
          )}
          {sel.kind === "new" && (
            <PersonaForm key="new" draftKey="persona:new" title="新建人格" subtitle="写下这个人格的身份、说话方式和工作习惯。保存后，创建或编辑助手时就能直接选用。" initialName="" initialText="" defaultText="" templateKey={null} onSaved={(p) => setSel({ kind: "persona", id: p.id })} mode="new" />
          )}
        </div>
      </section>
    </div>
  );
}

function PersonaForm(props: {
  title: string;
  subtitle: string;
  initialName: string;
  initialText: string;
  defaultText: string;
  templateKey: string | null;
  persona?: Persona;
  mode: "template" | "persona" | "new";
  draftKey: string;
  onSaved: (p: Persona) => void;
}) {
  const { refresh, showToast } = useStore();
  // 未保存的修改按人格保存在内存中，切换后返回仍在
  const base = useMemo(() => ({ name: props.initialName, text: props.initialText }), [props.initialName, props.initialText]);
  const ed = useEditDraft(props.draftKey, base);
  const { name, text } = ed.value;
  const setName = (v: string) => ed.set({ ...ed.value, name: v });
  const setText = (v: string) => ed.set({ ...ed.value, text: v });
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);

  async function save(asNew: boolean) {
    setErr("");
    try {
      const p = asNew || !props.persona
        ? await api<Persona>("/api/personas", { body: { name, text, templateKey: props.templateKey } })
        : await api<Persona>(`/api/personas/${props.persona.id}`, { method: "PUT", body: { name, text } });
      ed.clear();
      await refresh();
      showToast(`已保存「${p.name}」`);
      props.onSaved(p);
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function remove() {
    if (!props.persona) return;
    if (!armed) return setArmed(true);
    await api(`/api/personas/${props.persona.id}`, { method: "DELETE" });
    await refresh();
  }

  return (
    <div>
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{props.title}</h1>
          <p className="mt-1 text-sm text-muted">{props.subtitle}</p>
        </div>
        {props.mode === "persona" && (
          <Button variant="danger" onClick={remove} onMouseLeave={() => setArmed(false)}>
            <Trash2 size={14} /> {armed ? "确认删除？" : "删除"}
          </Button>
        )}
      </div>
      {ed.dirty && props.mode !== "new" && (
        <div className="-mt-4 mb-6 flex flex-wrap items-center gap-x-3 rounded-2xl bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800 animate-fade">
          <span>有未保存的修改。</span>
          <button className="press rounded-full bg-white px-3 py-0.5 font-medium ring-1 ring-amber-300 hover:ring-amber-500 cursor-pointer" onClick={ed.discard}>
            放弃修改
          </button>
        </div>
      )}
      <Field label="名称">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="人格名称" />
      </Field>
      <div className="mt-6 text-[13px] font-medium text-muted">人格设定</div>
      <textarea
        aria-label="人格设定"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="描述身份、说话方式和工作习惯…"
        className="mt-2 block min-h-72 w-full resize-y rounded-2xl bg-hover/60 px-4 py-3 text-[14px] leading-relaxed outline-none transition-colors placeholder:text-faint focus:bg-hover"
      />
      <PersonaHint text={text} />
      {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {props.mode === "persona" && (
          <Button variant="primary" onClick={() => save(false)} disabled={!name.trim() || !text.trim() || !!personaLengthError(text)}>
            保存
          </Button>
        )}
        <Button variant={props.mode === "persona" ? "ghost" : "primary"} onClick={() => save(true)} disabled={!name.trim() || !text.trim() || !!personaLengthError(text)}>
          另存为我的人格
        </Button>
        {props.defaultText && (
          <Button variant="quiet" disabled={text === props.defaultText} onClick={() => setText(props.defaultText)}>
            恢复默认
          </Button>
        )}
      </div>
    </div>
  );
}
