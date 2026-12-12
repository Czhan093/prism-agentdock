# 当前开发状态

更新：2026-10-24 · 负责人：Claude · 任务入口：[CURRENT_TASK.md](CURRENT_TASK.md)

## 本轮完成

- **R1–R6 已修复**，每项都有回归测试（`tests/` 共 31 项）：
  - R1：刷新后恢复运行状态、轮询到终态（`lib/store.ts`）
  - R2：可取消的公平信号量（`core/semaphore.ts`）
  - R3：必需交接资料完整纳入，否则发送前拒绝（`core/context.ts`）
  - R4：按会话保存草稿和已选记忆（store + Composer）
  - R5：新 Tab 交接在同一事务内幂等（`server/repo.ts`）
  - R6：按协议判断流结束；无终态的 EOF 标为 interrupted；取消能打断挂起的读取（`server/providers.ts`）
- `npm test`、`npm run typecheck`、`npm run build` 均通过。
- **Windows x64 安装器**：`release/AgentWorkspace-Setup-0.1.0-x64.exe`（未签名）。实际安装包的 18 项验收全部通过，见 [验收报告](reports/2026-10-24-windows-exe-acceptance.md)；架构决策见 [ADR 0002](decisions/0002-windows-desktop.md)。

- **Codex 补充项 F1–F3 已修复**（测试共 40 项）：
  - F1：验收脚本只清理带标记的 `aw-smoke*` 专用目录（`scripts/smoke-guard.mjs`）
  - F2：恢复轮询失败后按指数退避继续（上限 10 秒）
  - F3：提交时就把草稿移出输入框，确认事件不会再清空之后新写的内容；发送失败时与新内容合并恢复
- 已重新打包，SHA-256 `006DA6DA…7CCC`，安装版复验 15/15 通过。

- F1–F3 已经复核并关闭。安装版 P2 故障场景 5/5 通过（`scripts/desktop-faults.mjs`）。
- W4 阻塞：本机没有 Windows Sandbox 或 Hyper-V。可复现包放在 `scripts/w4-sandbox/`，还没实际运行。

- 验收测试目录已移入项目：只允许 `.local/aw-smoke-*`。便携版 EXE 实测 15/15 + 5/5 通过，`user-data/` 未受影响。

## 第一阶段（2026-10-24，Claude）

- 拆分 API 连接、模型配置、人格和助手；schema v2 迁移前自动备份。新增五步引导（可返回、不重复创建）、左侧导航（聊天、助手、模型与 API、记忆库、设置）、模型管理页、6 个人格模板与人格编辑。
- 测试 58 项、类型检查、构建都通过。新便携 EXE `477CE06C…E0B2`（已去掉助手颜色选择） 实测：phase1 34/34、smoke 15/15、faults 5/5。见 [第一阶段验收报告](reports/2026-10-24-phase1-acceptance.md)、[ADR 0003](decisions/0003-config-split.md)。
- 真实 `user-data/` 尚未迁移：下次双击 EXE 时执行，迁移前先备份。插件仍延期。

## 更名与标志（2026-10-25）

- 产品更名为 Prism AgentDock：便携入口改为根目录 `Prism AgentDock.exe`，安装器为 `PrismAgentDock-Setup-0.1.0-x64.exe`；EXE 内嵌新图标，应用内使用无底色棱镜 logo。数据目录保持兼容（ADR 0004）。
- 测试 61 项通过；新便携版 phase1 29/29、smoke 15/15、faults 5/5、tray 7/7。旧名 EXE 已移到 `release/legacy/`。
- 关闭窗口隐藏到系统托盘，托盘菜单“退出”才完全关闭；应用内 logo 已放大。

## 未验证 / 风险

W4 干净机器（未装 Node）、端口占用、SmartScreen 提示、真实 Provider 都未验证。没有代码签名，使用默认图标。

## 后续待办（不在本轮范围）

滚动摘要、费用价格表与预算、导出恢复、AI 交接摘要、Agent 复制、多 Workspace、开发版数据导入桌面版。

## Codex 前次定向复核（2026-10-24，40 项测试阶段）

F1–F3 代码复核通过，未发现新的阻断问题。40 项项目测试、类型检查、上轮独立 F2/F3 用例通过；目录检查拒绝项目、真实数据和旧测试目录，未调用清理。新安装器哈希已核对。安装版 15/15 属于 Claude 复验记录，本轮未重装复跑。安装版 F2/F3 故障注入、W4 和其他环境缺口继续保留。详见 reviews/2026-10-24-windows/FOLLOWUP.md；前次发现记录保存在同目录 REVIEW.md。

## Codex 最新定向复核（项目内验收目录）

47 项测试与类型检查通过；独立检查拒绝 5 类越界路径，合法测试路径返回绝对路径。脚本已把检查后的绝对路径传给便携版。根 EXE 哈希 11590473…D5272 未变；本轮未调用清理、未重新驱动 GUI。15/15 与 5/5 是 Claude 的根目录便携版执行记录。W4 和其他环境缺口继续保留。记录：reviews/2026-10-24-windows/PORTABLE_SCOPE.md。
