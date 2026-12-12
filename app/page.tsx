"use client";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { Onboarding } from "@/components/Onboarding";
import { AppShell } from "@/components/AppShell";

export default function Home() {
  const { ready, onboarded, load } = useStore();
  const [err, setErr] = useState("");
  useEffect(() => {
    load().catch((e) => setErr((e as Error).message));
  }, [load]);

  if (err) return <div className="grid h-screen place-items-center text-sm text-red-600">本地服务连接失败：{err}</div>;
  if (!ready) return <div className="h-screen" />;
  return onboarded ? <AppShell /> : <Onboarding />;
}
