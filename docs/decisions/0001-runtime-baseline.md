# ADR 0001：运行基线

- 运行方式：本机 Next.js 服务 + 浏览器界面，仅绑定 127.0.0.1。
- SQLite：使用 Node 24 内置 `node:sqlite`，避免 Windows 上编译原生模块；FTS5 trigram 已验证可用。要求 Node ≥ 24。
- Provider：未引入 AI SDK，改用约 150 行 fetch 适配器（OpenAI Chat Completions 兼容、Anthropic Messages、Mock），以便直接读取各家原始 usage 字段并减少依赖；如需更多提供方再评估。
- 未使用 shadcn/ui：界面组件较少，自写轻量组件以贴合“少框形”的视觉要求。
- 密钥：仅进程内存，重启需重新输入。
- 测试：Vitest，使用临时数据目录与 Mock Provider，不消耗真实 API。
