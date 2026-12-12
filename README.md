<p align="center">
  <img src="assets/brand/prism-app-icon.svg" width="84" alt="Prism AgentDock" />
</p>

<h1 align="center">Prism AgentDock</h1>

<p align="center">
  <strong>让多个自定义性格与工作方式的 AI 助手各自干活，并在你的指导与监督下协作推进流程。</strong><br />
  A local-first multi-agent workspace where you customize each AI agent's personality, model, memory, and tool permissions — and collaborate via one-click handoffs or supervised group chats.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-blue.svg" /></a>
  <img alt="Platform: Windows x64 Preview" src="https://img.shields.io/badge/Platform-Windows%20x64%20(Preview)-informational" />
  <img alt="Node: >=24" src="https://img.shields.io/badge/Node-%3E%3D24-brightgreen" />
</p>

---

## 核心特性 / Highlights

- **自定义性格与工作方式（Agent Customization）**
  - API 连接、模型配置、人格模板、助手与会话完全分离；同一个 API 可配多个模型，同一个模型可搭配不同人格快速“复制”出多位角色。
  - 修改助手配置自动生成不可变版本（`v1 → v2`）；已有对话保持原配置快照，由你手动决定何时“应用新设定”。
- **监督式多 Agent 协作群聊（Supervised Group Chat）**
  - 一键拉起多位不同角色进入协作群聊，自定义群聊目标与发言顺序；支持群内随时增减成员、调整顺序，并把常用组合保存为**协作小组模板**一键开群。
  - 支持 `@助手名` / `@所有人`、点名某位成员发言、以及**按顺序推进 1–3 轮讨论**；每条消息保持发言者独立人格与上下文，过程中实时显示进度，随时可点“**暂停推进**”插话指导。
- **一键打包交接（One-Click Handoff）**
  - 选中单聊或群聊中的任意消息（支持“最新回复 / 一键全选”），可选用**专用便宜辅助模型**一键“AI 提炼交接摘要”，投递为不可变资料卡，等待你在目标对话确认后才触发模型调用。
- **内置工具 & MCP 扩展插件（Per-Agent Tool Permissions）**
  - 开箱即用的内置工具：**联网查资料**、**读取网页内容**（防内网 SSRF）、**读取本地文件**、**保存本地文档**（严格限制在用户授权文件夹内，禁止写入可执行脚本）。
  - 支持接入标准 **MCP（Model Context Protocol）** 服务（HTTP / 本地 Stdio）。所有权限按助手单独授权，新增工具或插件默认不授权，让不同助手在群聊里真正分头干活。
- **低消耗本地长期记忆（Memory Chain）**
  - 全部聊天原文永久保存在本机 SQLite；长对话自动在后台增量整理为摘要链并抽取长期事实，支持指定便宜辅助模型以节省开销，本地零云端检索召回，且可随时查看、修改、清除、重建摘要或将单条事实加入“不再记住”名单。
- **本地优先与隐私可控（Local-First & Privacy）**
  - 默认直连你配置的模型 API，不经过任何维护者中转；自带**离线演示模式**，无需 API Key 即可体验完整流程。
  - API 密钥默认仅存服务内存；Windows 桌面版支持按连接勾选 **Windows DPAPI 系统级加密记住**（独立存放于数据库与备份包之外）；提供完整的数据备份、导出与恢复。

---

## 支持的模型服务 / Model Providers

内置快捷配置（地址均可编辑，也支持手动填写任意兼容端点）：

- **OpenAI**（官方）
- **Claude / Anthropic**（支持系统提示词 Prompt Caching 与 Thinking 展示）
- **DeepSeek**（含思考过程 `reasoning_content` 折叠展示）
- **Gemini / Google**（OpenAI 兼容接口）
- **Qwen / 阿里云百炼**（支持内地 / 新加坡 / 美国 / 香港区域选择）
- **Ollama（本地模型）** 与任意 **OpenAI / Anthropic 兼容自定义服务**
- **离线演示模式（Mock）**：零费用离线体验全部界面与协作流程

---

## 快速开始 / Quick Start

### 方式一：直接运行 Windows 便携版（推荐普通用户）

1. 前往本仓库右侧的 **[Releases](../../releases)** 页面下载最新的 `PrismAgentDock-Portable-*-x64.exe`。
2. 放进任意可写文件夹直接双击运行，无需安装 Node.js 或打开终端。
3. 聊天记录、助手设定、记忆库与日志会保存在同级目录的 `user-data/` 中；关闭窗口默认最小化到系统托盘，右键托盘图标选择“退出”可完全关闭。

> **提示**：当前发布包尚未购买商业代码签名，首次运行出现 Windows SmartScreen 提示属正常现象；如更放心也可按下方方式从源码自行运行或打包。

### 方式二：开发者模式（Node.js 24+，跨平台浏览器可用）

```bash
npm install
npm run dev
```

打开浏览器访问 `http://127.0.0.1:3210` 即可使用（本地数据默认保存在 `./data/workspace.db`，可通过环境变量 `AW_DATA_DIR` 修改）。

---

## 开发与桌面打包命令 / Development & Packaging

环境要求：**Node.js >= 24**（使用内置 `node:sqlite`）。

```bash
npm run typecheck      # TypeScript 严格类型检查
npm test               # 运行全部 Vitest 单元测试与端到端模拟测试
npm run build          # Next.js 生产构建

# Windows 桌面打包（Electron 45）
npm run desktop:dev    # 启动本地桌面开发版
npm run dist:portable  # 生成 Windows 便携版 EXE（输出到 release/ 与根目录）
npm run dist:win       # 生成 Windows NSIS 安装包
```

---

## 技术栈与目录结构 / Architecture

- **前端**：Next.js 16 (App Router) + React 19 + Tailwind CSS v4 + Zustand
- **本地服务与存储**：Next.js Route Handlers (Node.js runtime) + Node 24 原生 `node:sqlite` + FTS5 + 自写流式 `fetch` 适配器与 MCP 客户端
- **桌面宿主**：Electron 45（`utilityProcess` 托管独立本地服务 + 随机实例隔离 Token + Windows DPAPI `safeStorage` 加密保险库）

```text
├── app/          # Next.js 页面与本地 API Route Handlers
├── components/   # React 界面组件（聊天、群聊、交接、助手、模型、工具、记忆库、设置）
├── core/         # 纯领域逻辑（上下文预算、群聊视角装配、记忆链、工具目录，不依赖宿主）
├── server/       # SQLite 持久化与迁移、流式 Provider、工具沙盒、MCP 客户端、备份恢复
├── electron/     # Windows 桌面宿主、系统托盘、DPAPI 加密密钥保险库
├── lib/          # 前端状态管理与请求封装
├── tests/        # 单元测试与端到端模拟测试（不产生真实 API 费用）
└── docs/         # 架构决策 ADR、产品文档与开发进度记录
```

更多工程文档见：[PRD.md](PRD.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [ROADMAP.md](ROADMAP.md) · [docs/STATUS.md](docs/STATUS.md)

---

## 安全边界与当前限制 / Security & Known Limitations

- **云端数据边界**：调用云端模型时，所选助手人格、上下文消息、选中记忆、交接资料与工具返回结果会发送到你配置的 API Base URL。
- **本地文件与网络保护**：内置文件工具只允许访问你在“工具”页手动添加的目录（校验真实路径防穿越，且禁止写入 `.exe/.ps1/.bat` 等可执行文件）；网页抓取工具默认屏蔽本机与内网地址。
- **当前阶段（v0.1 Preview）**：
  - 桌面打包目前主要在 Windows x64 验证，macOS / Linux 桌面打包尚未适配（可使用 `npm run dev` 浏览器运行）。
  - 真实收费 API 目前已重点验证 DeepSeek；OpenAI / Anthropic / Qwen / Gemini 与第三方 MCP 插件的完整覆盖持续完善中。

---

## License

本项目采用 [MIT License](LICENSE) 开源。
