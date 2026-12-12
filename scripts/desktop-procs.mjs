// 只统计“本次测试实例”的进程：Electron 主进程及其子进程（渲染、GPU、后台服务）的命令行都带有 --user-data-dir=<测试目录>。
// 这样用户自己正在使用的 Prism AgentDock 不会被计入、也不会被影响。
import { execSync } from "node:child_process";
import path from "node:path";

// 所有桌面验收脚本都会导入本文件：从编辑器的扩展进程（例如编辑器里的 AI 助手）运行时会继承 ELECTRON_RUN_AS_NODE=1，
// 被测 EXE 会被当成 Node 启动并立即退出。在这里统一去掉，之后 spawn 出去的应用按正常方式启动。
delete process.env.ELECTRON_RUN_AS_NODE;

function ps(cmd) {
  return execSync(`powershell -NoProfile -Command "${cmd.replace(/"/g, '\\"')}"`).toString().trim();
}

/** 命令行包含测试目录名的进程数（含便携版外壳） */
export function testProcCount(testDir) {
  const tag = path.basename(testDir).replace(/'/g, "");
  return Number(ps(`(Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*AgentDock*' -and $_.CommandLine -like '*${tag}*' } | Measure-Object).Count`));
}

/** 本次测试实例中可见的顶层窗口数（.NET MainWindowHandle 只返回可见窗口） */
export function testVisibleWindows(testDir) {
  const tag = path.basename(testDir).replace(/'/g, "");
  return Number(
    ps(`$ids = (Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*AgentDock*' -and $_.CommandLine -like '*${tag}*' }).ProcessId; @(Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count`)
  );
}

/** 向本次测试实例的可见窗口发送 WM_CLOSE（与点击 × 相同） */
export function testCloseWindow(testDir) {
  const tag = path.basename(testDir).replace(/'/g, "");
  ps(`$ids = (Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*AgentDock*' -and $_.CommandLine -like '*${tag}*' }).ProcessId; Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }`);
}
