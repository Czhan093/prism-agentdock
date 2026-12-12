"use client";
import { Boxes, Brain, MessagesSquare, Settings, Users, Wrench } from "lucide-react";
import { useStore, type View } from "@/lib/store";
import { AssistantsPage } from "./AssistantsPage";
import { MemoryPage } from "./MemoryPage";
import { ModelsPage } from "./ModelsPage";
import { SettingsPage } from "./SettingsPage";
import { ToolsPage } from "./ToolsPage";
import { Workspace } from "./Workspace";
import { MissingKeysBanner } from "./KeyPrompt";
import { cx } from "./ui";

const NAV: { view: View; label: string; icon: typeof MessagesSquare }[] = [
  { view: "chat", label: "聊天", icon: MessagesSquare },
  { view: "assistants", label: "助手", icon: Users },
  { view: "models", label: "模型与 API", icon: Boxes },
  { view: "tools", label: "工具", icon: Wrench },
  { view: "memory", label: "记忆库", icon: Brain },
];

export function AppShell() {
  const { view, setView, toast } = useStore();
  const item = (v: View, label: string, Icon: typeof MessagesSquare) => (
    <button
      key={v}
      onClick={() => setView(v)}
      aria-current={view === v ? "page" : undefined}
      title={label}
      className={cx(
        "press group flex w-full flex-col items-center gap-1 rounded-2xl py-2.5 text-[11px] cursor-pointer",
        view === v ? "bg-white text-ink shadow-[0_1px_3px_rgba(0,0,0,0.08)]" : "text-muted hover:bg-hover hover:text-ink"
      )}
    >
      <Icon size={18} strokeWidth={view === v ? 2.2 : 1.8} className="transition-transform duration-300 group-hover:scale-110" />
      <span className="leading-none">{label}</span>
    </button>
  );
  return (
    <div className="flex h-screen overflow-hidden">
      <nav aria-label="主导航" className="flex w-[76px] shrink-0 flex-col items-center gap-1 px-2 pb-3 pt-3">
        <img src="/brand/prism-mark.svg" alt="Prism AgentDock" title="Prism AgentDock" width={46} height={46} className="mb-1.5 select-none" draggable={false} />
        {NAV.map((n) => item(n.view, n.label, n.icon))}
        <span className="flex-1" />
        {item("settings", "设置", Settings)}
      </nav>
      <main className="flex min-w-0 flex-1 flex-col">
        <MissingKeysBanner />
        <div className="min-h-0 flex-1">
        {/* 聊天页始终挂载：切换到其他页面时生成与草稿不受影响 */}
        <div className={cx("h-full", view !== "chat" && "hidden")}>
          <Workspace />
        </div>
        {view !== "chat" && (
          <div key={view} className="h-full animate-fade">
            {view === "assistants" && <AssistantsPage />}
            {view === "models" && <ModelsPage />}
            {view === "tools" && <ToolsPage />}
            {view === "memory" && <MemoryPage />}
            {view === "settings" && <SettingsPage />}
          </div>
        )}
        </div>
      </main>
      {toast && view !== "chat" && (
        <div className="fixed bottom-10 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-sm text-white shadow-lg animate-pop">{toast}</div>
      )}
    </div>
  );
}
