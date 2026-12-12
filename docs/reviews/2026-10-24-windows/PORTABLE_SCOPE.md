# 项目内验收目录定向复核

日期：2026-10-24 · 复核者：Codex

## 结论

定向复核通过，未发现新的阻断问题。验收脚本的持久测试数据集中到项目 `.local/aw-smoke-*`，真实便携版数据仍为 `user-data/`。本轮不清理旧项目外副本。

## 独立验证

- 8 个文件、47 项测试通过；类型检查通过。
- 实际调用 assertSafeTestDir，项目根、user-data、.local 本身、深层子目录和项目外 AppData 测试位置共 5 类路径均被拒绝。
- 合法的 `.local/aw-smoke-codex-check` 返回项目内绝对路径；只运行检查函数，没有创建或清理该目录。
- 源码确认 desktop-smoke 使用检查函数返回的路径更新 userData，desktop-faults 也直接将返回值交给应用，避免便携版解压后把相对路径解释到临时目录。
- 根目录 Agent Workspace.exe 的 SHA-256 仍为 `11590473D15A838E2DC95EFF16169FB8307FAE8DC7AB1B8203D95505912D5272`。
- 浏览器首页等待增加了等待时长，最终判断仍检查导航 Tab；没有把原失败断言删除。

项目回归测试另覆盖 `.local`/测试目录 junction、目录标记、安装版与根目录便携版等情况。本轮未改应用源码或运行真实数据清理。

## 验收边界

根目录便携 EXE 的完整验收 15/15、故障场景 5/5 属于 Claude 的实际执行记录，本轮未再次驱动窗口重跑。W4 干净 Windows 仍未验收；端口竞争、签名提示、真实 API 和其他系统/显示环境的既有缺口保留。

本机日常使用入口为 `<repo-root>\Agent Workspace.exe`。上传 GitHub 时按 .gitignore 提交源码和文档，程序作为 Release 产物，user-data 和 .local 不提交。
