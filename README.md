<p align="center">
  <img src="assets/brand/prism-app-icon.svg" width="84" alt="Prism AgentDock" />
</p>

<h1 align="center">Prism AgentDock</h1>

<p align="center">
  <strong>Create assistants with their own personalities, give each one a job and work through a shared plan in group chat.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-blue.svg" /></a>
  <img alt="Version: v0.3.0" src="https://img.shields.io/badge/Version-v0.3.0-purple" />
  <img alt="Languages: 8" src="https://img.shields.io/badge/Languages-8%20(English%20default)-teal" />
  <img alt="Platform: Windows x64 Preview" src="https://img.shields.io/badge/Platform-Windows%20x64%20(Preview)-informational" />
  <img alt="Node: >=24" src="https://img.shields.io/badge/Node-%3E%3D24-brightgreen" />
</p>

---

## Highlights

- **Plan a project together**
  - Choose **New team**, pick at least two assistants, then select **Plan the work**. For an open discussion, choose **Just chat**. You can also add a plan to an existing group.
  - Describe the result you want. Start with a suggested plan or change the assignments, role names, tasks and order. Plans contain 2–12 steps. The same assistant can take different roles in different projects.
  - For example, Mina suggests two approaches to a launch announcement, Kai writes a draft, Zoe checks the claims, and Kai revises it. With two people, the lead also checks the draft. Checkers can only use the tools you previously enabled for them.
  - **Save plan** makes no model calls. **Start first step** runs one assignment. Add notes between steps or use **View plan** to preview the next request, edit assignments or run the remaining steps. Each step sends the plan and relevant chat to its assigned model and may incur charges. A step can make extra calls when using tools.
  - The team receives the earlier results unless you exclude them. If the required work exceeds the available space, the step stops. A stopped or failed step stays pending. Changing the goal restarts progress. Editing a step keeps the completed steps before it. Saving a team template copies its plan without copying messages or progress.
- **Customizable Agent Personas & Working Styles**
  - Clean separation between API connections, model configs, persona templates, versioned agents, and conversation snapshots. One API connection supports multiple models, and you can duplicate an agent in one click to spin up specialized roles (e.g., Researcher, Designer, Reviewer).
  - Editing an agent creates an immutable revision (`v1 -> v2`); existing conversations stay pinned to their snapshot until you explicitly apply the new version.
- **Supervised Multi-Agent Group Chat**
  - Bring 2+ agents into a shared group chat with a customizable collaboration goal and speaking order. Add, remove, or reorder participants at any time, and save recurring lineups as reusable **Team Templates** for one-click launch.
  - Guide the workflow with `@AgentName` / `@all` mentions, call on any single agent directly, or advance **1–3 ordered discussion rounds** while watching live progress and pausing to steer at any moment. Each agent keeps its own distinct identity, model, and private memory.
- **One-Click Context Handoff + AI Summary**
  - Package selected messages (or the entire chat in one click) from any direct chat or group chat and deliver an immutable handoff card to another conversation without automatically triggering a paid API call.
  - Optionally distill long excerpts into a structured brief (Key Conclusions, Constraints, Next Steps) using a dedicated low-cost **Utility Model**.
- **Built-in Local Tools & MCP Extensions (Per-Agent Permissions)**
  - Ready-to-use built-in tools: **Web Search**, **Web Fetch** (with private-IP SSRF protection), **Read Local Files**, and **Save Local Notes** (strictly sandboxed to user-approved folders; executable scripts blocked).
  - Connect standard **MCP (Model Context Protocol)** servers over HTTP or local Stdio. All permissions are granted per agent with a default-deny policy — newly enabled tools or plugins are never auto-granted.
- **Low-Cost Local Long-Term Memory (Memory Chain)**
  - Full conversation history is stored permanently in local SQLite. Long chats incrementally summarize older turns in the background while extracting long-term facts (optionally using a cheaper utility model), recalled locally at zero cloud retrieval cost. Inspect, edit, clear, rebuild summaries, or block deleted facts from being re-learned.
- **Multi-Language Interface (English Default, 8 Languages)**
  - Defaults to **English** out of the box and lets you switch languages instantaneously from Onboarding or **Settings → General**, persisted locally in SQLite.
  - Every language option is labeled in its own native language (endonym): `English`, `简体中文`, `繁體中文`, `Français`, `日本語`, `한국어`, `Español`, `Deutsch`.
- **Local-First & Privacy-Focused**
  - Connects directly from your machine to the API endpoints you configure — no middleman proxy and no account required. Includes an offline **Demo Mode** to explore the full workflow without an API key.
  - API keys live in memory by default; on Windows desktop, you can opt in to **Windows DPAPI OS-level encryption** (stored outside the SQLite database and backup exports). Full one-click backup, export, import, and rollback restore included.

---

## Supported Model Providers

Built-in presets (all base URLs are editable, and any compatible custom endpoint is supported):

- **OpenAI** (Official API)
- **Claude / Anthropic** (with ephemeral prompt caching and collapsible thinking output)
- **DeepSeek** (with collapsible `reasoning_content` support)
- **Gemini / Google** (OpenAI-compatible endpoint)
- **Qwen / Alibaba Cloud Model Studio** (CN / Intl / US / HK region presets)
- **Ollama (Local Models)** and any **OpenAI / Anthropic-compatible** service
- **Offline Demo Mode (Mock)** for zero-cost testing

---

## Quick Start

### Windows folder preview

For the local v0.3.0 preview, extract `release/PrismAgentDock-0.3.0-x64.zip` into a new writable folder and use `Launch.cmd`. It starts with a separate profile in that folder. Opening the unpacked EXE directly uses the installed profile. The packaged service passed isolated team plan checks in demo mode. The Windows interface and launcher still need a manual check.

Opening an existing workspace creates a backup before upgrading to database version 7. You can recover chats under **Settings → Data**. To use v0.2.2 again, import the pre-upgrade v6 backup into a separate v0.2.2 profile. Later edits stay in the v0.3.0 workspace.

**Group chat in v0.2.2** picks the longest matching member name at each `@` and keeps the order of first mentions. Usage counts each relay turn once. Logs show the speaker recorded at the time of the turn. Older turns without a stored speaker show a dash.

### Option 1: Windows Portable Executable (No Setup Required)

1. Choose a Windows portable EXE from [Releases](../../releases), or use the local `Prism AgentDock.exe` after building with `npm run dist:portable`.
2. Place it in any writable folder and double-click to launch — no Node.js or terminal required.
3. Conversations, agents, memories, and backups are stored locally in a sibling `user-data/` directory. Closing the window minimizes to the system tray; right-click the tray icon and choose **Quit** to exit completely.

> **Note**: The portable binary is currently unsigned, so Windows SmartScreen may show a warning on first launch. You can also run or build it directly from source below.

### Option 2: Run from Source (Node.js 24+, Cross-Platform Web UI)

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:3210` in your browser. Data is stored in `./data/workspace.db` (configurable via `AW_DATA_DIR`).

---

## Development & Packaging Commands

Requires **Node.js >= 24** (uses built-in `node:sqlite`).

```bash
npm run typecheck      # Strict TypeScript check
npm test               # Run all Vitest unit & simulated end-to-end tests
npm run build          # Production Next.js build

# Windows Desktop Packaging (Electron 45)
npm run desktop:dev    # Launch local desktop dev build
npm run dist:portable  # Build Windows portable EXE (release/ + repo root)
npm run dist:win       # Build Windows NSIS installer
```

---

## Architecture & Repository Layout

- **Frontend**: Next.js 16 (App Router) + React 19 + Tailwind CSS v4 + Zustand
- **Local Server & Storage**: Next.js Route Handlers (Node.js runtime) + Node 24 `node:sqlite` + FTS5 + custom streaming `fetch` adapters & MCP client
- **Desktop Host**: Electron 45 (`utilityProcess` hosting the standalone server, per-launch random instance token, system tray, and Windows DPAPI `safeStorage` vault)

```text
├── app/          # Next.js pages and local API route handlers
├── components/   # React UI (chat, group chat, handoff, agents, models, tools, memory, settings)
├── core/         # Host-agnostic domain logic (context budgeting, group framing, memory chain, tool catalog)
├── server/       # SQLite persistence & migrations, streaming providers, tool sandbox, MCP client, backups
├── electron/     # Windows desktop host, system tray, and DPAPI secret vault
├── lib/          # Client state store and API helpers
├── tests/        # Unit and end-to-end mock test suites (zero API cost)
└── docs/         # ADRs, design docs, and verification logs
```

---

## Security & Current Limitations

- **Cloud Inference Boundary**: When calling a cloud provider, the active agent's persona, context messages, selected memories, handoff cards, and tool outputs are sent directly to your configured Base URL.
- **Local Tool Sandboxing**: File tools are restricted to directories you explicitly approve in the **Tools** page (canonical path check prevents traversal; executable extensions like `.exe/.ps1/.bat` cannot be written). Web Fetch blocks loopback and private network addresses to prevent SSRF.
- **v0.3.0 Preview Status**
  - Defaults to English with built-in 8-language switching (`English`, `简体中文`, `繁體中文`, `Français`, `日本語`, `한국어`, `Español`, `Deutsch`).
    - Use **Preview what’s sent** to see the next model request locally. In a group the preview covers the first speaker. Later calls may include new messages or tool output.
  - Tool definitions and earlier tool results count toward the estimated input limit. Expand **Model requests** on a tool-assisted reply for per-request estimates and usage. A failed follow-up can leave an incomplete subtotal.
  - **AI summarize handoff** opens a comparison. Choose **Use summary** to replace the draft, or cancel to keep your text. A summary must fit the input budget. Direct handoff accepts up to 60,000 characters of content and 500 characters of task instructions.
  - Desktop packaging targets Windows x64; macOS/Linux users can run the full web app locally via `npm run dev`.
  - Real cloud API verification has focused on DeepSeek; broader real-API testing across OpenAI, Anthropic, Gemini, Qwen, and third-party MCP servers is ongoing.

---

## License

Released under the [MIT License](LICENSE).
