"use client";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { Onboarding } from "@/components/Onboarding";
import { AppShell } from "@/components/AppShell";

export default function Home() {
  const { ready, onboarded, load } = useStore();
  const { t, info } = useI18n();
  const [err, setErr] = useState("");
  useEffect(() => {
    load().catch((e) => setErr((e as Error).message));
  }, [load]);
  useEffect(() => {
    document.documentElement.lang = info.htmlLang;
  }, [info.htmlLang]);

  if (err) return <div className="grid h-screen place-items-center text-sm text-red-600">{t("app.connectError", { err })}</div>;
  if (!ready) return <div className="h-screen" />;
  return onboarded ? <AppShell /> : <Onboarding />;
}
