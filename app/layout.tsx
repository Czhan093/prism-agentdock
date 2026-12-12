import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Prism AgentDock",
  description: "让多个自定义 AI 助手各自工作，由你来串联",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
