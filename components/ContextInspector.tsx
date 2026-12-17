"use client";
import { useState } from "react";
import { ScanText } from "lucide-react";
import type { ChatTurn, MessageMeta } from "@/core/types";
import { useI18n } from "@/lib/i18n";
import { api } from "@/lib/api";
import { Button, Modal } from "./ui";

interface Preview {
  agent: string;
  model: string;
  estimated: number;
  budget: number;
  system: string;
  turns: ChatTurn[];
  tools: { name: string }[];
  toolTokens: number;
  trimmed: number;
  recalled: number;
  summary: boolean;
}

export function ContextInspector({ id, content, memoryIds, speakerId, planId }: {
  id: string; content: string; memoryIds: string[]; speakerId?: string; planId?: string;
}) {
  const { t, locale } = useI18n();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function inspect() {
    setLoading(true);
    setError("");
    try {
      setPreview(await api<Preview>(`/api/conversations/${id}/context`, { body: { content, memoryIds, speakerId, planId } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <Button variant="quiet" data-inspect-context disabled={loading || (!planId && !content.trim())} onClick={inspect}>
        <ScanText size={14} /> {loading ? t("common.loading") : t("context.inspect")}
      </Button>
      <Modal open={!!preview || !!error} onClose={() => { setPreview(null); setError(""); }} width="max-w-2xl">
        <h2 className="pr-8 text-lg font-semibold">{t("context.inspect")}</h2>
        <p className="mt-1 text-sm text-muted">{t("context.note")}</p>
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
        {preview && (
          <div data-context-preview className="mt-5 text-sm">
            <div className="rounded-2xl bg-hover/70 p-4">
              <div className="flex flex-wrap justify-between gap-2 font-medium">
                <span className="break-all">{preview.agent} · {preview.model}</span>
                <span className="tabular-nums">~{preview.estimated.toLocaleString(locale)} / {preview.budget.toLocaleString(locale)} tokens</span>
              </div>
              <progress className="my-2 h-1.5 w-full accent-ink" value={preview.estimated} max={preview.budget} aria-label={t("context.inspect")} />
              <div className="text-xs text-muted">
                {t("chat.memoryUsedRecalled", { count: preview.recalled })}
                {preview.summary && " · " + t("chat.memoryUsedSummary")}
                {t("chat.trimmedCount", { count: preview.trimmed })}
              </div>
            </div>
            <div className="mt-3 divide-y divide-line">
              {[
                { label: t("context.system"), body: preview.system },
                ...(preview.tools.length ? [{ label: t("nav.tools") + " · ~" + preview.toolTokens + " tokens", body: JSON.stringify(preview.tools, null, 2) }] : []),
                ...preview.turns.map(turn => ({ label: turn.role === "user" ? t("handoff.userLabel") : preview.agent, body: turn.content })),
              ].map(({ label, body }, i, items) => (
                <details key={i} open={i === items.length - 1}>
                  <summary className="cursor-pointer truncate py-3 font-medium">{label} <span className="ml-2 font-normal text-muted">{body.slice(0, 75)}</span></summary>
                  <div className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-hover/50 p-3 text-[13px] leading-relaxed">{body}</div>
                </details>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

export function RequestDetails({ requests }: { requests: NonNullable<MessageMeta["requests"]> }) {
  const { t } = useI18n();
  return (
    <details className="mt-2 text-xs text-muted">
      <summary className="cursor-pointer">{t("context.requests")} · {requests.length}</summary>
      <ol className="mt-2 divide-y divide-line rounded-xl bg-hover/60 px-3">
        {requests.map(({ estimatedInput, budget, usage, tools }, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2 tabular-nums">
            <span>#{i + 1} · ~{estimatedInput} / {budget} tokens</span>
            <span>{usage?.inputTokens ?? "?"} → {usage?.outputTokens ?? "?"} tokens
              {usage?.source === "estimated" ? t("chat.usageEstimatedTag") : usage?.source !== "actual" ? t("chat.usageUnknownTag") : ""}
            </span>
            {!!tools.length && <span className="w-full break-all">{t("nav.tools")} · {tools.join(", ")}</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}
