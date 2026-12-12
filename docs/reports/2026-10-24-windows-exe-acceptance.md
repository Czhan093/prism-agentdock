# Windows EXE 验收报告

日期：2026-10-24 · 执行：Claude

## 产物

| 项 | 值 |
| --- | --- |
| 路径 | `release/AgentWorkspace-Setup-0.1.0-x64.exe` |
| 大小 | 125,761,963 字节（约 120 MB；F1–F3 修复后重建） |
| SHA-256 | `006DA6DAC2938C3AAB1B255153971C42D07B5B6F6FB50370A5F4C6D9C6257CCC`（初版 79059DC8…4B49 已被替换） |
| 签名 | 未签名（Get-AuthenticodeSignature = NotSigned），只适合内部测试 |
| 运行时 | Electron 45.0.0 / Node 24.22.0（随包），Next.js 16.4.3 standalone |
| 环境 | Windows 11 专业版 64-bit build 26200（开发机，装有 Node 24.20） |

## 检查方式

用 `/S /D=%LOCALAPPDATA%\AW 安装 测试\Agent Workspace` 静默安装（路径同时含空格和中文）。用 `node scripts/desktop-smoke.mjs <exe> <测试 userData>` 通过 Chromium 远程调试驱动已安装的真实窗口：页面里的请求都经过主进程注入凭证；启动 EXE 时从 PATH 中去掉 Node/npm。另外从开始菜单快捷方式启动一次，使用默认 userData。

## 结果

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 安装，生成开始菜单和桌面快捷方式 | 通过 | 安装器退出码 0，两个 .lnk 都存在 |
| 从开始菜单快捷方式启动，显示窗口，没有命令行窗口 | 通过 | 窗口标题 "Agent Workspace"，conhost 子进程数 0；截图 `exe-first-launch.png`（引导页） |
| 窗口加载本机服务；PATH 中去掉 Node 后仍可启动 | 通过 | smoke：`http://127.0.0.1:<动态端口>/` |
| 渲染进程没有 Node 能力 | 通过 | smoke |
| 离线 Mock：建连接、两个 Agent、两个 Tab | 通过 | smoke（Mock 不访问网络；未断网测试） |
| 两个 Agent 并行，停止一个不影响另一个 | 通过 | cancelled / complete |
| R5 交接到新 Tab：重试返回原目标；校验失败不留空会话；目标不自动调用模型 | 通过 | same/dup=true，400，会话数 3，资料卡 1 |
| R3 超预算交接资料在发送前被拒绝 | 通过 | 400，提示“超过输入预算” |
| R1 生成中刷新：停止按钮恢复、可以停止、消息不重复 | 通过 | had=true，cancelled，uniq |
| R4 切换 Tab 后草稿保持，且不串到其他 Tab | 通过 | B 为空，回到 A 草稿仍在 |
| 第二次启动：不开新实例 | 通过 | 第二个进程退出码 0，进程数不变 |
| 生成中关闭窗口：无残留进程 | 通过 | Agent Workspace.exe 进程数 0 |
| 重启后恢复历史和设置；生成中退出的回答标为 interrupted | 通过 | convs=3，last=interrupted |
| 再次打开直接进首页 | 通过 | Tab 数 3 |
| 数据在 userData，不在安装目录 | 通过 | 安装目录 *.db 数 0 |
| 覆盖重装后保留数据，新安装读得到旧历史 | 通过 | db 哈希不变；重开后 convs=3，agents=[Marcus, Nova] |
| 卸载后保留用户数据 | 通过 | exe 已删除，两个 userData 都在 |
| 安装路径含空格和中文 | 通过 | 以上测试都在该路径下进行 |

R2（排队取消）和 R6（异常 EOF）由单元测试和集成测试覆盖（`tests/semaphore.test.ts`、`tests/providers.test.ts`、`tests/runs.test.ts`）。在安装包里没有单独构造超过 3 个并发或网络断流的场景。

## 未验证

- **干净 Windows 环境**：没有在未装 Node、看不到源码目录的机器或账户上测试，只在启动时从 PATH 去掉了 Node。这一项单独标为未验收。
- **端口冲突**：设计上使用动态空闲端口，并用实例凭证做健康校验，不会误连其他服务；但没有构造真实的端口占用场景。
- **SmartScreen 实际提示**：安装器未签名；本次是命令行安装，没有经过下载标记（MOTW）后双击的流程。
- **真实 OpenAI / Anthropic / 兼容端点**：没有测试（没有密钥）；只验证了 Mock。
- **高 DPI、多显示器、其他 Windows 版本**：未测试。

## F1–F3 修复后复验（2026-10-24）

- 重新打包、覆盖安装到同一路径，安装器退出码 0。
- 验收脚本加了目录保护（`scripts/smoke-guard.mjs`）：
  - 先确认没有正在运行的实例，再检查目录；
  - 目录名必须以 `aw-smoke` 开头；
  - 解析真实路径（junction 会被识别）；
  - 拒绝真实 userData、项目目录、安装目录、用户目录和磁盘根目录及它们的上下级；
  - 非空目录必须带 `.aw-smoke-dir` 标记，否则不清理。
- 实测：把真实数据目录 `%APPDATA%agent-workspace` 和旧测试目录 `userdata-smoke` 传给脚本，都被拒绝；真实数据库的哈希前后一致。
- 用 `aw-smoke-run` 目录重跑验收：15/15 通过。
- F2 和 F3 由单元测试覆盖（`tests/store.test.ts` 新增 4 项）。安装版里没有专门制造“恢复请求连续失败”或“确认前继续输入”的场景。

## 安装版 P2 故障场景（2026-10-24，SHA-256 006DA6DA…7CCC）

脚本：`node scripts/desktop-faults.mjs "<exe>" <aw-smoke 开头的目录>`。用 CDP 的 Fetch 拦截，在已安装的真实窗口里注入故障；测试目录 `aw-smoke-faults` 受目录保护约束。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| F2：生成中刷新后，恢复请求连续失败 3 次，期间一直显示“正在重试”，仍处于生成中 | 通过 | 失败 3 次（旧实现第 2 次失败后就停止轮询），retry=true，stillRunning=true |
| F2：接口恢复后收敛到 complete，提示消失，消息不重复 | 通过 | converged，last=complete，uniq，retryGone |
| F3：发送请求被挂起时写下新草稿，放行后新草稿仍在输入框里 | 通过 | text="第二条草稿"，已发送消息可见 |
| F3：挂起后返回 400，原消息与期间写的内容合并恢复 | 通过 | "原消息

补充" |
| 退出后无残留进程 | 通过 | 进程数 0 |

## W4 干净环境：阻塞

- 本机没有安装 Windows Sandbox（`WindowsSandbox.exe` 不存在），也没有 Hyper-V 服务。启用需要管理员权限并修改系统功能，本轮没有执行。
- 已准备好可复现的包：运行 `powershell -File scriptsw4-sandboxmake-wsb.ps1`，会生成 `%LOCALAPPDATA%aw-w4W4.wsb`。
  - Sandbox 内断网；release 只读映射，不映射源码。
  - 登录后自动运行 `check.ps1`，依次检查：无 Node/npm；静默安装到含空格和中文的路径；从快捷方式启动；userData 数据库；无命令行窗口；截图；关闭后无残留；二次启动；卸载保留数据。
  - 结果写入 `%LOCALAPPDATA%aw-w4outesults.txt`。
- 两个脚本都已通过 PowerShell 语法解析，`.wsb` 已生成并核对；但 `check.ps1` 还没在任何沙盒中实际运行过。
- 局限：沙盒里没有 Node，没法跑基于 CDP 的完整界面验收，check.ps1 只覆盖安装、启动、数据和退出生命周期。

## 测试目录移入项目（2026-10-24）

- 目录保护改为只允许 `<项目>/.local/aw-smoke*`：必须是 .local 的直接子目录，按真实路径判断。项目根、`user-data/`、源码、.local 本身及更深层、项目外路径一律拒绝；`.local` 或测试目录若是指向别处的 junction 也会被拒绝。便携版 EXE 放在项目根时，不把项目根当作安装目录。`tests/smoke-guard.test.ts` 共 7 项。
- 发现并修复脚本问题：便携版 EXE 会解压到 %TEMP% 运行，相对路径的 `--user-data-dir` 会被解析到临时目录，和目录保护检查的不是同一个目录。现在 desktop-smoke 校验后传给应用的是绝对真实路径（desktop-faults 原本就是）。
- 用根目录的便携版 `Agent Workspace.exe` 实测：
  - 拒绝 `user-data`、`.`、`.local`、`%APPDATA%aw-smoke-x` 四个路径；
  - `.localaw-smoke-run` 验收 15/15 通过。“再次打开进入首页”这一项改为等页面渲染（最多 10 秒），因为便携版解压后启动较慢，判断条件没有改；
  - `.localaw-smoke-faults` 故障场景 5/5 通过；
  - `user-data/data/workspace.db` 修改时间不变，测试后无残留进程。
- W4 沙盒包由 Codex 改为生成在 `.localw4-sandbox`，本轮没有改动。
