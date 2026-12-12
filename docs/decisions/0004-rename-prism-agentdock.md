# ADR 0004：更名为 Prism AgentDock 并替换标志

状态：已采用（2026-10-25）

## 命名

| 场景 | 写法 |
| --- | --- |
| 正式名称、窗口标题、安装包显示名 | Prism AgentDock |
| npm 包名 / 仓库名建议 | `prism-agentdock` |
| 便携版入口 | 根目录 `Prism AgentDock.exe` |
| 构建产物 | `release/PrismAgentDock-Portable-<版本>-x64.exe`、`release/PrismAgentDock-Setup-<版本>-x64.exe` |

- `appId` 保持 `local.agentworkspace.app` 不变，已安装的旧版可以原位升级，开始菜单和卸载信息不会出现两份。
- 内部健康检查标识 `agent-workspace` 不变，它只用于本机实例校验，用户看不到。

## 数据目录（不让旧数据“消失”）

- 便携版：仍是 EXE 旁的 `user-data/`，改名前后共用。
- 安装版（`electron/data-dir.cjs`）：如果 `%APPDATA%\agent-workspace` 已存在就继续使用；全新安装才使用 `%APPDATA%\Prism AgentDock`。显式 `--user-data-dir` 的情况不受影响。

## 标志

- 源文件：`assets/brand/`，由 `make-brand.mjs` 生成。包括主标（四个切面 + 右下细高光）、小图标（双色切面）、应用图标（深色圆角底），以及 32 px 及以下用的应用图标小尺寸版。
- 应用内（导航、引导页、浏览器标签图标）：使用无底色的主标（`public/brand/prism-mark.svg`、`app/icon.svg`）。
- EXE、窗口、安装器图标：深色圆角应用图标。`scripts/make-icons.cjs` 用 Electron 离屏渲染生成透明 PNG，打包成 16–256 px 的 `build/icon.ico`；16–32 px 用小尺寸版。
- electron-builder 改用 `signExecutable: false`：保留图标和版本信息写入，但仍不做代码签名。原来的 `signAndEditExecutable: false` 会连图标一起跳过。
- 修改标志后运行 `npm run brand:icons`，再重新打包。
