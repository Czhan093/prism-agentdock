import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Prism AgentDock",
  description: "Let custom AI assistants work independently while you direct how they connect.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
