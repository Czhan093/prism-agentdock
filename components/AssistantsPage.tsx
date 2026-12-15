"use client";
import { useEffect, useMemo, useState } from "react";
import { Copy, Loader2, MessageSquarePlus, Plus, Trash2 } from "lucide-react";
import type { Agent, Conversation, Persona } from "@/core/types";
import { api } from "@/lib/api";
import { useEditDrafts, useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { useEditDraft } from "@/lib/useEditDraft";
import { AssistantFields, PersonaHint, assistantDraftOf, saveAssistant, type AssistantDraft } from "./config";
import { personaLengthError, DEFAULT_PERSONA_KEY } from "@/core/personas";
import { Avatar, Button, Field, Input, Segmented, cx } from "./ui";

export function AssistantsPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"assistants" | "personas">("assistants");
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-4 px-6 pt-5 pb-1">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "assistants", label: t("assistants.tabAssistants") },
            { value: "personas", label: t("assistants.tabPersonas") },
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
  const { t } = useI18n();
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
          <h2 className="text-[15px] font-semibold tracking-tight">{t("assistants.tabAssistants")}</h2>
          <Button variant="quiet" onClick={() => setSelected("new")} disabled={!models.some((m) => m.enabled)}>
            <Plus size={14} /> {t("assistants.newBtn")}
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
                    {`assistant:${a.id}` in editDrafts && <span className="ml-1.5 text-[11px] font-normal text-amber-600">{t("common.unsaved")}</span>}
                  </span>
                  <span className="block truncate text-xs text-muted">{m?.displayName ?? a.model}</span>
                </span>
              </button>
            );
          })}
          {selected === "new" && (
            <div className="flex items-center gap-3 rounded-2xl bg-white px-3 py-2.5 text-sm font-medium shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
              <Plus size={14} className="text-muted" /> {t("assistants.newDraftItem")}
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
  const { models, refresh, showToast, openTab, setView, conversations } = useStore();
  const { t, defaultPersona } = useI18n();
  const base = useMemo<AssistantDraft>(() => assistantDraftOf(agent, models, defaultPersona.text), [agent, models, defaultPersona.text]);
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
      showToast(agent ? t("assistants.savedRev", { rev: a.revision }) : t("assistants.createdToast", { name: a.name }));
      onSaved(a);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function chat() {
    if (!agent) return;
    const c = await api<Conversation>("/api/conversations", { body: { agentId: agent.id, title: t("onboarding.chatWithTitle", { name: agent.name }) } });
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
        name: `${draft.name.trim() || agent.name}${t("common.copySuffix")}`.slice(0, 40),
        color: "",
      };
      const created = await saveAssistant(copyDraft, null);
      await refresh();
      showToast(t("assistants.duplicatedToast", { name: created.name }));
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
          <h1 className="text-2xl font-semibold tracking-tight">{agent ? agent.name : t("assistants.createTitle")}</h1>
          <p className="mt-1 text-sm text-muted">
            {agent ? t("assistants.metaLine", { rev: agent.revision, count: usedBy }) : t("assistants.createSubtitle")}
          </p>
        </div>
        {agent && (
          <div className="flex gap-1">
            <Button variant="ghost" onClick={chat}>
              <MessageSquarePlus size={14} /> {t("assistants.newChatBtn")}
            </Button>
            <Button variant="ghost" disabled={busy || !draft.modelConfigId} onClick={duplicate} title={t("assistants.duplicateTitle")}>
              <Copy size={14} /> {t("assistants.duplicateBtn")}
            </Button>
            <Button variant="danger" onClick={remove} onMouseLeave={() => setArmed(false)}>
              <Trash2 size={14} /> {armed ? t("common.confirmDelete") : t("common.delete")}
            </Button>
          </div>
        )}
      </div>
      {ed.dirty && (
        <div className="-mt-4 mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800 animate-fade">
          <span>
            {t("common.unsavedNotice")}
            {agent ? t("assistants.unsavedExistingHint") : ""}
          </span>
          <button className="press rounded-full bg-white px-3 py-0.5 font-medium ring-1 ring-amber-300 hover:ring-amber-500 cursor-pointer" onClick={ed.discard}>
            {t("common.discardChanges")}
          </button>
        </div>
      )}
      <AssistantFields value={draft} onChange={setDraft} />
      {agent && <p className="mt-6 text-xs text-faint">{t("assistants.versionNote")}</p>}
      {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
      <Button variant="primary" className="mt-6" onClick={save} disabled={busy || (!!agent && !ed.dirty) || !draft.name.trim() || !draft.modelConfigId || !!personaLengthError(draft.persona.text)}>
        {busy && <Loader2 size={15} className="animate-spin" />}
        {agent ? t("common.save") : t("assistants.createBtn")}
      </Button>
    </div>
  );
}

function Personas() {
  const { personaTemplates, personas } = useStore();
  const { t, defaultPersona } = useI18n();
  const [sel, setSel] = useState<{ kind: "template"; key: string } | { kind: "persona"; id: string } | { kind: "new" }>({ kind: "template", key: personaTemplates[0]?.key ?? "general" });
  const persona = sel.kind === "persona" ? personas.find((p) => p.id === sel.id) ?? null : null;
  const rawTemplate = sel.kind === "template" ? personaTemplates.find((tpl) => tpl.key === sel.key) ?? null : null;
  const template = rawTemplate && rawTemplate.key === DEFAULT_PERSONA_KEY
    ? { ...rawTemplate, name: defaultPersona.name, summary: defaultPersona.summary, text: defaultPersona.text }
    : rawTemplate;
  useEffect(() => {
    if (sel.kind === "persona" && !persona) setSel({ kind: "template", key: DEFAULT_PERSONA_KEY });
  }, [sel, persona]);

  const item = (active: boolean) => cx("press block w-full rounded-2xl px-3 py-2 text-left cursor-pointer", active ? "bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "hover:bg-hover/70");

  return (
    <div className="flex h-full">
      <aside className="w-72 shrink-0 overflow-y-auto px-3 pt-4 pb-6">
        <div className="px-2 pb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-faint">{t("personas.platformDefault")}</div>
        {personaTemplates.map((tpl) => {
          const isDef = tpl.key === DEFAULT_PERSONA_KEY;
          return (
            <button key={tpl.key} className={item(sel.kind === "template" && sel.key === tpl.key)} onClick={() => setSel({ kind: "template", key: tpl.key })}>
              <span className="block text-sm font-medium">{isDef ? defaultPersona.name : tpl.name}</span>
              <span className="block truncate text-xs text-muted">{isDef ? defaultPersona.summary : tpl.summary}</span>
            </button>
          );
        })}
        <div className="mt-5 flex items-center justify-between px-2 pb-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-faint">{t("personas.myPersonas")}</span>
          <Button variant="quiet" className="h-7" onClick={() => setSel({ kind: "new" })}>
            <Plus size={13} /> {t("assistants.newBtn")}
          </Button>
        </div>
        {personas.length === 0 && <p className="px-2 text-xs text-faint">{t("personas.emptyHint")}</p>}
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
              subtitle={t("personas.templateSubtitle")}
              initialName={t("personas.defaultCopyName")}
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
              subtitle={t("personas.customSubtitle")}
              initialName={persona.name}
              initialText={persona.text}
              defaultText={persona.templateKey === DEFAULT_PERSONA_KEY ? defaultPersona.text : (personaTemplates.find((tpl) => tpl.key === persona.templateKey)?.text ?? persona.text)}
              templateKey={persona.templateKey}
              persona={persona}
              onSaved={(p) => setSel({ kind: "persona", id: p.id })}
              mode="persona"
            />
          )}
          {sel.kind === "new" && (
            <PersonaForm key="new" draftKey="persona:new" title={t("personas.newTitle")} subtitle={t("personas.newSubtitle")} initialName="" initialText="" defaultText="" templateKey={null} onSaved={(p) => setSel({ kind: "persona", id: p.id })} mode="new" />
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
  const { t } = useI18n();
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
      showToast(t("personas.savedToast", { name: p.name }));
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
            <Trash2 size={14} /> {armed ? t("common.confirmDelete") : t("common.delete")}
          </Button>
        )}
      </div>
      {ed.dirty && props.mode !== "new" && (
        <div className="-mt-4 mb-6 flex flex-wrap items-center gap-x-3 rounded-2xl bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800 animate-fade">
          <span>{t("common.unsavedNotice")}</span>
          <button className="press rounded-full bg-white px-3 py-0.5 font-medium ring-1 ring-amber-300 hover:ring-amber-500 cursor-pointer" onClick={ed.discard}>
            {t("common.discardChanges")}
          </button>
        </div>
      )}
      <Field label={t("config.name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("config.personaNamePlaceholder")} />
      </Field>
      <div className="mt-6 text-[13px] font-medium text-muted">{t("config.personaTextareaLabel")}</div>
      <textarea
        aria-label={t("config.personaTextareaLabel")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("config.personaTextareaPlaceholder")}
        className="mt-2 block min-h-72 w-full resize-y rounded-2xl bg-hover/60 px-4 py-3 text-[14px] leading-relaxed outline-none transition-colors placeholder:text-faint focus:bg-hover"
      />
      <PersonaHint text={text} />
      {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {props.mode === "persona" && (
          <Button variant="primary" onClick={() => save(false)} disabled={!name.trim() || !text.trim() || !!personaLengthError(text)}>
            {t("common.save")}
          </Button>
        )}
        <Button variant={props.mode === "persona" ? "ghost" : "primary"} onClick={() => save(true)} disabled={!name.trim() || !text.trim() || !!personaLengthError(text)}>
          {t("config.saveAsMyPersona")}
        </Button>
        {props.defaultText && (
          <Button variant="quiet" disabled={text === props.defaultText} onClick={() => setText(props.defaultText)}>
            {t("common.restoreDefault")}
          </Button>
        )}
      </div>
    </div>
  );
}
