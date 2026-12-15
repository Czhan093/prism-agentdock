"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Globe, Layers, Loader2, Share2, Sparkles } from "lucide-react";
import type { Conversation, ParamSupport } from "@/core/types";
import { api } from "@/lib/api";
import { personaLengthError } from "@/core/personas";
import { useStore, type OnboardingDraft } from "@/lib/store";
import { useI18n, type Locale } from "@/lib/i18n";
import { AssistantFields, ProviderFields, assistantDraftOf, emptyProviderDraft, providerDraftOf, type AssistantDraft, type ProviderDraft } from "./config";
import { assistantStep, modelStep, persistDraft, providerStep, type ModelDraft } from "@/lib/onboarding";
import { RemoteModelList } from "./ModelsPage";
import { Avatar, Button, Field, Input, Segmented, cx } from "./ui";

/**
 * 首次配置。所有输入保存在本组件状态中，返回上一步不丢失；
 * 已创建的连接/模型/助手记录 ID，再次提交时更新而不是重复创建。
 * 服务端只保存实体 ID 与步骤号（不保存密钥或表单文本），刷新后可续接。
 */
export function Onboarding() {
  const { providers, models, agents, onboardingDraft, refresh, openTab } = useStore();
  const { t, locale, setLocale, locales, defaultPersona } = useI18n();
  const resume = useRef(onboardingDraft ?? {}).current;
  const initProvider = providers.find((p) => p.id === resume.providerId) ?? null;
  const initModel = models.find((m) => m.id === resume.modelConfigId) ?? null;
  const initAssistant = agents.find((a) => a.id === resume.assistantId) ?? null;

  const steps = [
    t("onboarding.step.welcome"),
    t("onboarding.step.api"),
    t("onboarding.step.model"),
    t("onboarding.step.assistant"),
    t("onboarding.step.start"),
  ];

  const [step, setStep] = useState(Math.min(resume.step ?? 0, initAssistant ? 4 : initModel ? 3 : initProvider ? 2 : 0));
  const [maxStep, setMaxStep] = useState(step);
  const [ids, setIds] = useState<OnboardingDraft>({ providerId: initProvider?.id, modelConfigId: initModel?.id, assistantId: initAssistant?.id });
  const [pDraft, setPDraft] = useState<ProviderDraft>(initProvider ? providerDraftOf(initProvider) : emptyProviderDraft());
  const [mDraft, setMDraft] = useState<ModelDraft>(
    initModel
      ? { modelId: initModel.modelId, displayName: initModel.displayName === initModel.modelId ? "" : initModel.displayName, temperature: initModel.params.temperature }
      : { modelId: "", displayName: "", temperature: "unknown" }
  );
  const [aDraft, setADraft] = useState<AssistantDraft>(assistantDraftOf(initAssistant, models, defaultPersona.text));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // When switching language before editing the default persona, keep the default persona text in sync with the chosen locale.
  const prevDefaultText = useRef(defaultPersona.text);
  useEffect(() => {
    if (prevDefaultText.current !== defaultPersona.text) {
      const oldText = prevDefaultText.current;
      prevDefaultText.current = defaultPersona.text;
      if (!initAssistant) {
        setADraft((d) =>
          d.persona.source?.kind === "template" && d.persona.text === oldText
            ? { ...d, persona: { ...d.persona, text: defaultPersona.text } }
            : d
        );
      }
    }
  }, [defaultPersona.text, initAssistant]);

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
      if (!provider) throw new Error(t("onboarding.errNeedProvider"));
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
      if (!assistant) throw new Error(t("onboarding.errNeedAssistant"));
      const c = await api<Conversation>("/api/conversations", { body: { agentId: assistant.id, title: t("onboarding.chatWithTitle", { name: assistant.name }) } });
      await api("/api/settings", { body: { onboarded: true, onboardingDraft: null } });
      await refresh();
      openTab(c);
    });

  const back = step > 0 && (
    <Button variant="ghost" onClick={() => go(step - 1)} disabled={busy}>
      <ArrowLeft size={15} /> {t("onboarding.prev")}
    </Button>
  );

  const langSelect = (
    <label className="inline-flex items-center gap-1.5 rounded-full bg-hover/80 px-2.5 py-1 text-xs text-muted hover:text-ink">
      <Globe size={13} className="shrink-0" />
      <select
        aria-label={t("settings.language")}
        value={locale}
        onChange={(e) => void setLocale(e.target.value as Locale)}
        className="cursor-pointer bg-transparent pr-1 text-xs font-medium text-ink outline-none"
      >
        {locales.map((l) => (
          <option key={l.code} value={l.code}>
            {l.nativeLabel}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-72 shrink-0 flex-col justify-between px-10 py-12 md:sticky md:top-0 md:flex md:h-screen">
        <div className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
          <img src="/brand/prism-mark.svg" alt="" width={34} height={34} className="-ml-1 select-none" draggable={false} />
          Prism AgentDock
        </div>
        <ol className="relative space-y-7">
          <span className="absolute bottom-2 left-[11px] top-2 w-px bg-line" />
          {steps.map((s, i) => {
            const reachable = i <= maxStep && !busy;
            return (
              <li key={i}>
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
        <div className="space-y-3">
          {langSelect}
          <p className="text-xs leading-relaxed text-faint">{t("onboarding.localFooter")}</p>
        </div>
      </aside>

      <main className="relative flex flex-1 items-center justify-center px-6 py-16">
        <div className="absolute right-6 top-5 md:hidden">{langSelect}</div>
        <div className="w-full max-w-xl" key={step}>
          {step === 0 && (
            <div className="animate-rise">
              <h1 className="text-4xl font-semibold leading-tight tracking-tight">
                {t("onboarding.heroLine1")}
                <br />
                <span className="text-muted">{t("onboarding.heroLine2")}</span>
              </h1>
              <ul className="mt-12 space-y-7">
                {[
                  { icon: Sparkles, title: t("onboarding.feat1Title"), desc: t("onboarding.feat1Desc") },
                  { icon: Layers, title: t("onboarding.feat2Title"), desc: t("onboarding.feat2Desc") },
                  { icon: Share2, title: t("onboarding.feat3Title"), desc: t("onboarding.feat3Desc") },
                ].map(({ icon: I, title, desc }, i) => (
                  <li key={i} className="flex gap-4 animate-rise" style={{ animationDelay: `${120 + i * 90}ms` }}>
                    <I size={18} className="mt-0.5 shrink-0 text-muted" />
                    <div>
                      <div className="font-medium">{title}</div>
                      <div className="mt-0.5 text-sm text-muted">{desc}</div>
                    </div>
                  </li>
                ))}
              </ul>
              <Button variant="primary" className="mt-14" onClick={() => { setMaxStep((m) => Math.max(m, 1)); go(1); }}>
                {t("onboarding.startSetup")} <ArrowRight size={15} />
              </Button>
            </div>
          )}

          {step === 1 && (
            <div className="animate-rise">
              <StepTitle n={1} total={steps.length} title={t("onboarding.apiTitle")} desc={t("onboarding.apiDesc")} />
              <ProviderFields value={pDraft} onChange={setPDraft} existing={provider} />
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={saveProviderStep} disabled={busy}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {provider ? t("common.saveAndContinue") : t("common.continue")} <ArrowRight size={15} />
                </Button>
              </Footer>
            </div>
          )}

          {step === 2 && provider && (
            <div className="animate-rise">
              <StepTitle n={2} total={steps.length} title={t("onboarding.modelTitle")} desc={t("onboarding.modelDesc", { name: provider.name })} />
              <div className="space-y-6">
                <RemoteModelList provider={provider} autoLoad={provider.kind !== "mock"} onPick={(id, name) => setMDraft((d) => ({ ...d, modelId: id, displayName: name !== id ? name : d.displayName }))} selected={mDraft.modelId} />
                <Field label={t("onboarding.modelId")} hint={t("onboarding.modelIdHint")}>
                  <Input placeholder={t("onboarding.modelIdPlaceholder")} value={mDraft.modelId} onChange={(e) => setMDraft((d) => ({ ...d, modelId: e.target.value }))} />
                </Field>
                <Field label={t("onboarding.displayNameOptional")}>
                  <Input placeholder={mDraft.modelId || t("onboarding.displayNamePlaceholder")} value={mDraft.displayName} onChange={(e) => setMDraft((d) => ({ ...d, displayName: e.target.value }))} />
                </Field>
                <Field label={t("onboarding.temperature")} hint={t("onboarding.temperatureHint")}>
                  <div className="pt-1">
                    <TemperatureSupport value={mDraft.temperature} onChange={(temp) => setMDraft((d) => ({ ...d, temperature: temp }))} />
                  </div>
                </Field>
              </div>
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={saveModelStep} disabled={busy || !mDraft.modelId.trim()}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {model ? t("common.saveAndContinue") : t("common.continue")} <ArrowRight size={15} />
                </Button>
              </Footer>
            </div>
          )}

          {step === 3 && (
            <div className="animate-rise">
              <StepTitle n={3} total={steps.length} title={t("onboarding.assistantTitle")} desc={t("onboarding.assistantDesc")} />
              <AssistantFields value={aDraft} onChange={setADraft} />
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={saveAssistantStep} disabled={busy || !aDraft.name.trim() || !aDraft.modelConfigId || !!personaLengthError(aDraft.persona.text)}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {assistant ? t("common.saveAndContinue") : t("common.create")} <ArrowRight size={15} />
                </Button>
              </Footer>
            </div>
          )}

          {step === 4 && provider && model && assistant && (
            <div className="animate-rise">
              <StepTitle n={4} total={steps.length} title={t("onboarding.reviewTitle")} desc={t("onboarding.reviewDesc")} />
              <dl className="space-y-6">
                <Summary label={t("onboarding.summaryApi")} onEdit={() => go(1)}>
                  {provider.name} · {provider.kind === "mock" ? t("kind.mock") : t("kind.service")}
                  <div className="text-xs text-muted">
                    {provider.kind === "mock" ? t("onboarding.demoOfflineDesc") : provider.baseUrl}
                    {provider.kind !== "mock" && (provider.hasSecret ? t("onboarding.keyLoadedShort") : t("onboarding.keyNotSetShort"))}
                  </div>
                </Summary>
                <Summary label={t("onboarding.summaryModel")} onEdit={() => go(2)}>
                  {model.displayName}
                  {model.displayName !== model.modelId && <span className="text-muted"> · {model.modelId}</span>}
                </Summary>
                <Summary label={t("onboarding.summaryAssistant")} onEdit={() => go(3)}>
                  <div className="flex items-center gap-2">
                    <Avatar name={assistant.name} color={assistant.color} size={22} /> {assistant.name}
                  </div>
                  <div className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-muted">{assistant.persona || t("onboarding.noPersonaSet")}</div>
                  {assistant.modelConfigId !== model.id && <div className="mt-1 text-xs text-amber-600">{t("onboarding.modelMismatch")}</div>}
                </Summary>
              </dl>
              <Footer err={err} back={back}>
                <Button variant="primary" onClick={finish} disabled={busy || assistant.modelConfigId !== model.id}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {t("onboarding.startUsing")} <ArrowRight size={15} />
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
  const { t } = useI18n();
  return (
    <Segmented
      value={value}
      onChange={onChange}
      options={[
        { value: "unknown", label: t("common.unknown") },
        { value: "supported", label: t("common.supported") },
        { value: "unsupported", label: t("common.unsupported") },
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
  const { t } = useI18n();
  return (
    <div className="flex gap-6">
      <dt className="w-24 shrink-0 pt-0.5 text-[13px] text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 text-[15px]">{children}</dd>
      <button type="button" onClick={onEdit} className="press shrink-0 self-start text-[13px] text-muted hover:text-ink cursor-pointer">
        {t("common.edit")}
      </button>
    </div>
  );
}

function StepTitle({ n, total, title, desc }: { n: number; total: number; title: string; desc: string }) {
  const { t } = useI18n();
  return (
    <div className="mb-10">
      <div className="text-xs font-medium uppercase tracking-[0.18em] text-faint">{t("onboarding.stepCounter", { n: n + 1, total })}</div>
      <h2 className="mt-2 text-3xl font-semibold tracking-tight">{title}</h2>
      <p className="mt-2 text-[15px] text-muted">{desc}</p>
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md bg-hover px-1.5 py-0.5 font-mono text-[11px] text-ink">{children}</kbd>;
}
