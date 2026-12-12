# ADR 0002：Windows 桌面打包

状态：已采用，已用实际安装包验证（2026-10-24）

## 选择

Electron 45.0.0（内置 Node 24.22.0）+ Next.js 16.4.3 `output: "standalone"` + electron-builder 26.18.0 NSIS（x64）。不改写业务层；Tauri 留作后续备选。

## 进程拓扑与启动

- 主进程 `electron/main.cjs`：单实例锁 → 显示“正在启动…” → 在 127.0.0.1 取空闲端口 → `utilityProcess.fork(resources/server/server.js)` → 轮询 `/api/health`（带实例凭证，校验 `app === "agent-workspace"`）→ 加载页面。失败时弹出重试/退出对话框，不白屏。
- 服务进程使用 Electron 自带 Node（utilityProcess），不依赖系统 Node/npm；`node:sqlite` + FTS5 trigram 已在 Electron 45 运行时验证。
- 环境变量：`PORT`、`HOSTNAME=127.0.0.1`、`AW_DATA_DIR=<userData>/data`、`AW_DESKTOP_TOKEN=<每次启动随机 32 字节>`。
- 实例凭证：主进程通过 `session.webRequest.onBeforeSendHeaders` 只给本实例来源注入 `x-aw-instance`；渲染进程拿不到，也不出现在 URL 或日志里。服务端 `guard` 在设置了凭证时要求它，原有 Host/Origin/客户端头校验保留。浏览器开发模式不设凭证，行为不变。
- 退出：最后一个窗口关闭 → 结束自己启动的服务进程 → 退出。运行中的生成在下次启动时按已有逻辑标为 interrupted 并保留部分内容。

## 打包

- `npm run desktop:prepare`：`next build` + `scripts/prepare-standalone.mjs`（补齐 `.next/static`/`public`，剔除 data/docs/tests/.env，把符号链接实体化）。
- electron-builder 会剔除 extraResources 里的 `node_modules`，所以改用 `scripts/after-pack.cjs` 把 standalone 原样复制到 `resources/server`（位于 asar 之外）。
- 运行时依赖移入 devDependencies，`app.asar` 里只有 `electron/` 和 package.json。
- 窗口：`nodeIntegration:false`、`contextIsolation:true`、`sandbox:true`、`webSecurity:true`；禁止新窗口，外部 http(s) 链接交给系统浏览器；拒绝所有权限请求，只放行 clipboard-sanitized-write。

## 数据

userData = `%APPDATA%\agent-workspace`（Electron 取 package name）。数据库在 `data/`，日志在 `logs/desktop.log`（只记服务状态摘要）。不写安装目录。卸载不删除 userData。密钥仍只存在服务内存里。

## 已知限制

- 未签名（NotSigned）：Windows SmartScreen 可能拦截，需要点“仍要运行”。
- 使用 Electron 默认图标，可执行文件版本信息未写入（`signAndEditExecutable: false`）。
- 没有提供浏览器开发版数据的导入流程（开发版数据在 `./data`，桌面版是另一套数据目录）。
