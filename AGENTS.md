# 项目开发规范

适用于本目录及子目录。用户最新的明确要求优先，包括用户指定的验收要求。当前任务见 docs/CURRENT_TASK.md，状态摘要见 docs/STATUS.md。

## 阅读

- 会话开始只需本文件和 docs/CURRENT_TASK.md；必要时看 STATUS 的相关部分。上下文中已有且没有变化的文件不重复读取。最新代码与实际验证结果优先于陈旧的完成声明。
- 先用 rg 定位符号和调用关系，再读相关函数、直接依赖和对应测试。必要的调查不受行数上限限制，但长时间找不到原因时先简短自检方向。
- PRD、ARCHITECTURE、ROADMAP、审查、报告和 docs/history 按需定位阅读。不全文读取旧报告、整个目录、锁文件、数据库、构建日志或 node_modules。
- 默认单执行者，不为省 Token 自行开启多个子 Agent；用户明确要求协作时再划分文件所有权。

## 产品与实现边界

- 项目统一放在本目录。产品名 Prism AgentDock（原名 Agent Workspace）；便携版入口为根目录 `Prism AgentDock.exe`，数据在 `user-data/`。源码、文档和打包脚本可以提交，EXE、发布目录和私有数据按 .gitignore 排除。
- Agent、Model、Conversation、Workspace 分离；Tab 是视图；会话使用配置快照，模型或身份变更由用户显式应用；修改人格不改变已有助手和会话。
- 会话历史独立，记忆先按作用域过滤；Handoff 主动投递后等待目标用户提交，不自动调用目标模型。
- 原始记录本地保存；摘要不覆盖原文，必要的交接资料不得静默丢弃；云端推理的数据发送范围要说明清楚。
- 领域逻辑不直接依赖桌面宿主；TypeScript 严格检查。沿用已有的 Next.js、node:sqlite、fetch 适配器，不为对齐旧建议而重写。
- 密钥默认只存在服务内存中，不进入浏览器持久化、源码、数据库、日志或导出。数据目录：
  - 便携版：EXE 旁的 `user-data/`；
  - 安装版：已有 `%APPDATA%\agent-workspace` 则继续使用，否则用 `%APPDATA%\Prism AgentDock`；
  - 测试显式指定的隔离目录优先。
- 数据结构变更必须提供迁移、迁移前备份和恢复路径；不删除 `user-data/` 或用户数据。
- 请求流标识会话与 Run；取消、刷新、断流、排队和重启都要有准确状态；请求与完整交接用例保持幂等。
- Provider 能力和用量未知时明确标注；费用估算不是账单。日常使用 Mock，不在测试中默认调用收费 API。
- 桌面验收的测试目录只能放在项目内 `.local\aw-smoke-*`，经 `scripts/smoke-guard.mjs` 校验后，把绝对路径传给应用；不要绕过这个校验。
- 不新增与当前任务无关的自动协作、插件、云账户、计费或大规模重构；不覆盖其他开发者的改动。

## 按影响范围验证

验证范围与改动风险匹配：保留必要的正确性检查，减少无效重复。

| 改动类型 | 默认验证 |
| --- | --- |
| 纯文档、说明文字 | 检查内容、路径和链接；不运行测试、构建或打包，不更新 EXE |
| 纯视觉（logo、图标、颜色、间距、尺寸） | 查看实际效果；图标检查透明背景和必要的小尺寸。只有改动影响类型或组件逻辑时，才补类型检查或对应检查；不默认跑聊天、迁移、并发、断网等验收。设计连续迭代时先给预览，定稿后再统一更新产物 |
| 功能、业务逻辑 | 先运行能覆盖本次行为的相关测试；修复缺陷时保留有效的复现和回归测试。一批相关修改完成后，按实际影响统一补类型检查、构建或全套回归，不在每个小步骤重复 |
| 数据迁移、密钥、并发、请求生命周期、应用启动与退出、依赖、打包配置 | 保留充分验证。涉及桌面行为时必须检查实际打包产物，开发版通过不能替代。需要扩大验证范围时，简短说明具体风险，选用相关的验收脚本，不机械地全部跑一遍 |

- 修复先复现；不能删测试、放宽断言、隐藏错误，或靠强制刷新掩盖问题。
- 已通过的检查，在相关代码、依赖和环境没变时复用结果；失败、修改或发现新风险后，只重跑受影响的部分。
- 多个测试可以一次执行并输出摘要，但必须保留真实退出码，不能因为只看 grep/head 的输出而漏掉失败。完整日志留在本地，失败时再读相关段落。
- 只汇报实际做过的检查；不编造兼容性、Token 消耗或节省比例。

## 构建与交付

- `dist:portable` 已包含生产构建；同一代码状态下，不额外重复执行生产构建。
- 需要新版 EXE 时，在一批修改结束后统一打包。只有用户明确要求，或改动影响安装流程时，才更新安装器。
- 纯文档修改不更新 EXE；不要交付旧 EXE 却声称它包含新修改。根目录 EXE 被占用时不要关闭用户进程，说明情况并等用户关闭。
- 更新报告、计算哈希或修改任务勾选时，不重跑业务验收。
- 一批任务完成后更新简短的 STATUS 和 CURRENT_TASK 勾选；小幅视觉迭代不单独写长报告；只有真正的架构决策才写 ADR；历史记录移入 docs/history。
- 环境阻塞的事项（如 W4 干净机验收）在环境变化前不重复调查或尝试，保持“未完成”标记。
- 最终回复说明改了什么、验证了什么、还有什么具体限制即可，不重复历史验收清单。
- 未获用户指令时，不推送、不发布、不外发消息；不关闭安全软件，不绕过系统安全提示。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
