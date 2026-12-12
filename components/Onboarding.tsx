"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Layers, Loader2, Share2, Sparkles } from "lucide-react";
import type { Conversation, ParamSupport } from "@/core/types";
import { api } from "@/lib/api";
import { personaLengthError, DEFAULT_PERSONA_KEY } from "@/core/personas";
import { useStore, type OnboardingDraft } from "@/lib/store";
import { AssistantFields, KINDS, ProviderFields, assistantDraftOf, emptyProviderDraft, providerDraftOf, type AssistantDraft, type ProviderDraft } from "./config";
import { assistantStep, modelStep, persistDraft, providerStep, type ModelDraft } from "@/lib/onboarding";
import { RemoteModelList } from "./ModelsPage";
import { Avatar, Button, Field, Input, Segmented, cx } from "./ui";

const STEPS = ["欢迎", "配置 API", "添加模型", "创建助手", "开始"];

/**
 * 首次配置。所有输入保存在本组件状态中，返回上一步不丢失；
 * 已创建的连接/模型/助手记录 ID，再次提交时更新而不是重复创建。
 * 服务端只保存实体 ID 与步骤号（不保存密钥或表单文本），刷新后可续接。
 */
export function Onboarding() {
  const { providers, models, agents, personaTemplates, onboardingDraft, refresh, openTab } = useStore();
  const resume = useRef(onboardingDraft ?? {}).current;
  const initProvider = providers.find((p) => p.id === resume.providerId) ?? null;
  const initModel = models.find((m) => m.id === resume.modelConfigId) ?? null;
  const initAssistant = agents.find((a) => a.id === resume.assistantId) ?? null;
  const generalText = personaTemplates.find((t) => t.key === DEFAULT_PERSONA_KEY)?.text ?? "";

  const [step, setStep] = useState(Math.min(resume.step ?? 0, initAssistant ? 4 : initModel ? 3 : initProvider ? 2 : 0));
  const [maxStep, setMaxStep] = useState(step);
  const [ids, setIds] = useState<OnboardingDraft>({ providerId: initProvider?.id, modelConfigId: initModel?.id, assistantId: initAssistant?.id });
  const [pDraft, setPDraft] = useState<ProviderDraft>(initProvider ? providerDraftOf(initProvider) : emptyProviderDraft());
  const [mDraft, setMDraft] = useState<ModelDraft>(
    initModel
      ? { modelId: initModel.modelId, displayName: initModel.displayName === initModel.modelId ? "" : initModel.displayName, temperature: initModel.params.temperature }
      : { modelId: "", displayName: "", temperature: "unknown" }
  );
  const [aDraft, setADraft] = useState<AssistantDraft>(assistantDraftOf(initAssistant, models, generalText));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const provider = providers.find((p) => p.id === ids.providerId) ?? null;
  const model = models.find((m) => m.id === ids.modelConfigId) ?? null;
  const assistant = agents.find((a) => a.id === ids.assistantId) ?? null;

  // 演示模式默认填入 mock-1：只在进入这一步且还没填写时填一次，之后用户清空或改写都不再覆盖
  useEffect(() => {
    if (step === 2 && provider?.kind === "mock") setMDraft((d) => (d.modelId.trim() ? d : { ...d, modelId: "mock-1" }));
  }, [step, provider?.kind]);

  function go(n: number) {
    setErr("");
    setStep(n);
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr("");
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const advance = async (next: OnboardingDraft, to: number, cap?: number) => {
    setIds(next);
    await persistDraft(next, to);
    await refresh();
    setMaxStep((m) => Math.max(cap !== undefined ? Math.min(m, cap) : m, to));
    go(to);
  };

  const saveProviderStep = () =>
    run(async () => {
      const next = await providerStep(ids, pDraft, provider);
      setPDraft((d) => ({ ...d, apiKey: "" })); // 密钥已交给本机服务内存，界面不保留
      await advance(next, 2);
    });

  const saveModelStep = () =>
    run(async () => {
      if (!provider) throw new Error("请先配置 API 连接");
      const r = await modelStep(ids, mDraft, provider.id, model);
      setADraft((d) => ({ ...d, modelConfigId: r.model.id }));
      // 模型 ID 变化后，已创建的助手需要在下一步重新保存
      await advance(r.ids, 3, r.modelChanged && ids.assistantId ? 3 : undefined);
    });

  const saveAssistantStep = () =>
    run(async () => {
      const r = await assistantStep(ids, aDraft, assistant);
      await advance(r.ids, 4);
    });

  const finish = () =>
    run(async () => {
      if (!assistant) throw new Error("请先创建助手");
      const c = await api<Conversation>("/api/conversations", { body: { agentId: assistant.id, title: `和 ${assistant.name} 的对话` } });
      await api("/api/settings", { body: { onboarded: true, onboardingDraft: null } });
      await refresh();
      openTab(c);
    });

  const back = step > 0 && (
    <Button variant="ghost" onClick={() => go(step - 1)} disabled={busy}>
      <ArrowLeft size={15} /> 上一步
    </Button>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-72 shrink-0 flex-col justify-between px-10 py-12 md:flex">
        <div className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
          <img src="/brand/prism-mark.svg" alt="" width={34} height={34} className="-ml-1 select-none" draggable={false} />
          Prism AgentDock
        </div>
        <ol className="relative space-y-7">
          <span className="absolute bottom-2 left-[11px] top-2 w-px bg-line" />
          {STEPS.map((s, i) => {
            const reachable = i <= maxStep && !busy;
            return (
              <li key={s}>
                <button
                  type="button"
                  disabled={!reachable}
                  onClick={() => go(i)}
                  aria-current={i === step ? "step" : undefined}
                  className={cx("relative flex items-center gap-4 text-left", reachable && i !== step && "cursor-pointer group")}
                >
                  <span
                    className={cx(
                      "relative z-10 grid size-6 place-items-center rounded-full text-[11px] font-semibold transition-all duration-500",
                      i === step ? "scale-110 bg-ink text-white shadow-[0_0_0_5px_rgba(0,0,0,0.06)]" : i < maxStep || (i <= maxStep && i < step) ? "bg-ink text-white group-hover:scale-110" : i <= maxStep ? "bg-canvas text-ink ring-1 ring-ink/40" : "bg-canvas text-faint ring-1 ring-line"
                    )}
                  >
                    {i < maxStep && i !== step ? <Check size={12} /> : i + 1}
                  </span>
                  <span className={cx("text-sm transition-colors duration-300", i === step ? "font-medium text-ink" : reachable ? "text-muted group-hover:text-ink" : "text-faint")}>{s}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="text-xs leading-relaxed text-faint">所有对话与记忆保存在你电脑上的本地数据库中。</p>
      </aside>

      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-xl" key={step}>
          {step === 0 && (
            <div className="animate-rise">
              <h1 className="text-4xl font-semibold leading-tight tracking-tight">
                创建属于你的助手，
                <br />
                <span className="text-muted">让它们各自工作，再由你来串联。</span>
              </h1>
              <ul className="mt-12 space-y-7">
                {[
                  { icon: Sparkles, t: "模型与人格分离", d: "一个 API 连接可配置多个模型，同一模型可以扮演不同人格的助手。" },
                  { icon: Layers, t: "多 Tab 并行", d: "每个 Tab 是一段独立对话，拥有自己的历史，可同时生成。" },
                  { icon: Share2, t: "一键交接", d: "把一个 Tab 的成果打包，交给更擅长下一步的助手。" },
                ].map(({ icon: I, t, d }, i) => (
                  <li key={t} className="flex gap-4 animate-rise" style={{ animationDelay: `${120 + i * 90}ms` }}>
                    <I size={18} className="mt-0.5 shrink-0 text-muted" />
                    <div>
                      <div className="font-medium">{t}</div>
                      <div className="mt-0.5 text-sm text-muted">{d}</div>
                    </div>
                  </li>
                ))}
              </ul>
              <Button variant="primary" className="mt-14" onClick={() => { setMaxStep((m) => Math.max(m, 1)); go(1); }}>
                开始配置 <ArrowRight size={15} />
              </Button>
            </div>
          )}

          {step === 1 && (
            <div className="animate-rise">
              <StepTitle n={1} title="配置 API 连接" desc="选择模型服务的快捷配置，或填写你自己的服务地址。" />
              <ProviderFields value={pDraft} onChange={setPDraft} existing={provider} />
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={saveProviderStep} disabled={busy}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {provider ? "保存并继续" : "继续"} <ArrowRight size={15} />
                </Button>
              </Footer>
            </div>
          )}

          {step === 2 && provider && (
            <div className="animate-rise">
              <StepTitle n={2} title="添加模型" desc={`为「${provider.name}」添加一个模型。之后还可以继续添加更多模型。`} />
              <div className="space-y-6">
                <RemoteModelList provider={provider} autoLoad={provider.kind !== "mock"} onPick={(id, name) => setMDraft((d) => ({ ...d, modelId: id, displayName: name !== id ? name : d.displayName }))} selected={mDraft.modelId} />
                <Field label="模型 ID" hint="可以从上方列表选择，也可以手动填写提供商的模型 ID。">
                  <Input placeholder="例如 gpt-4o-mini" value={mDraft.modelId} onChange={(e) => setMDraft((d) => ({ ...d, modelId: e.target.value }))} />
                </Field>
                <Field label="显示名称（可选）">
                  <Input placeholder={mDraft.modelId || "显示名称"} value={mDraft.displayName} onChange={(e) => setMDraft((d) => ({ ...d, displayName: e.target.value }))} />
                </Field>
                <Field label="温度参数" hint="不确定时保持“未知”：未知或不支持的参数不会发送。">
                  <div className="pt-1">
                    <TemperatureSupport value={mDraft.temperature} onChange={(t) => setMDraft((d) => ({ ...d, temperature: t }))} />
                  </div>
                </Field>
              </div>
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={saveModelStep} disabled={busy || !mDraft.modelId.trim()}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {model ? "保存并继续" : "继续"} <ArrowRight size={15} />
                </Button>
              </Footer>
            </div>
          )}

          {step === 3 && (
            <div className="animate-rise">
              <StepTitle n={3} title="创建助手" desc="选择模型和人格。同一个模型也能扮演完全不同的助手。" />
              <AssistantFields value={aDraft} onChange={setADraft} />
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={saveAssistantStep} disabled={busy || !aDraft.name.trim() || !aDraft.modelConfigId || !!personaLengthError(aDraft.persona.text)}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {assistant ? "保存并继续" : "创建"} <ArrowRight size={15} />
                </Button>
              </Footer>
            </div>
          )}

          {step === 4 && provider && model && assistant && (
            <div className="animate-rise">
              <StepTitle n={4} title="确认配置" desc="点击左侧步骤或“上一步”可以返回修改，不会重复创建。" />
              <dl className="space-y-6">
                <Summary label="API 连接" onEdit={() => go(1)}>
                  {provider.name} · {KINDS.find((k) => k.value === provider.kind)?.label}
                  <div className="text-xs text-muted">
                    {provider.kind === "mock" ? "离线演示，不调用真实 API" : provider.baseUrl}
                    {provider.kind !== "mock" && (provider.hasSecret ? " · 密钥已加载到内存（重启后需重新输入）" : " · 未设置密钥")}
                  </div>
                </Summary>
                <Summary label="模型" onEdit={() => go(2)}>
                  {model.displayName}
                  {model.displayName !== model.modelId && <span className="text-muted"> · {model.modelId}</span>}
                </Summary>
                <Summary label="助手" onEdit={() => go(3)}>
                  <div className="flex items-center gap-2">
                    <Avatar name={assistant.name} color={assistant.color} size={22} /> {assistant.name}
                  </div>
                  <div className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-muted">{assistant.persona || "（未设置人格）"}</div>
                  {assistant.modelConfigId !== model.id && <div className="mt-1 text-xs text-amber-600">助手使用的模型与上一步不同，请返回“创建助手”重新保存。</div>}
                </Summary>
              </dl>
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={finish} disabled={busy || assistant.modelConfigId !== model.id}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  开始使用 <ArrowRight size={15} />
                </Button>
              </Footer>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

export function TemperatureSupport({ value, onChange }: { value: ParamSupport; onChange: (v: ParamSupport) => void }) {
  return (
    <Segmented
      value={value}
      onChange={onChange}
      options={[
        { value: "unknown", label: "未知" },
        { value: "supported", label: "支持" },
        { value: "unsupported", label: "不支持" },
      ]}
    />
  );
}

function Footer({ err, back, children }: { err: string; back: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-12">
      {err && <p className="mb-4 text-sm text-red-600 animate-fade">{err}</p>}
      <div className="flex items-center gap-2">
        {back}
        <span className="flex-1" />
        {children}
      </div>
    </div>
  );
}

function Summary({ label, children, onEdit }: { label: string; children: React.ReactNode; onEdit: () => void }) {
  return (
    <div className="flex gap-6">
      <dt className="w-20 shrink-0 pt-0.5 text-[13px] text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 text-[15px]">{children}</dd>
      <button type="button" onClick={onEdit} className="press shrink-0 self-start text-[13px] text-muted hover:text-ink cursor-pointer">
        修改
      </button>
    </div>
  );
}

function StepTitle({ n, title, desc }: { n: number; title: string; desc: string }) {
  return (
    <div className="mb-10">
      <div className="text-xs font-medium uppercase tracking-[0.18em] text-faint">Step {n + 1} / {STEPS.length}</div>
      <h2 className="mt-2 text-3xl font-semibold tracking-tight">{title}</h2>
      <p className="mt-2 text-[15px] text-muted">{desc}</p>
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md bg-hover px-1.5 py-0.5 font-mono text-[11px] text-ink">{children}</kbd>;
}

