# W4 干净环境验收：在 Windows Sandbox 内运行（无 Node/npm、不映射源码）。结果写入 C:\w4-out。
$ErrorActionPreference = "Continue"
$out = "C:\w4-out"; New-Item -ItemType Directory -Force $out | Out-Null
$log = Join-Path $out "results.txt"
function R($name, $ok, $detail = "") { $line = "{0}  {1}  {2}" -f ($(if ($ok) { "PASS" } else { "FAIL" }), $name, $detail); Add-Content $log $line -Encoding utf8; Write-Host $line }
Set-Content $log ("W4 run " + (Get-Date -Format o) + " | " + (Get-CimInstance Win32_OperatingSystem).Caption + " build " + [Environment]::OSVersion.Version.Build) -Encoding utf8

R "环境无 Node/npm" (-not (Get-Command node -ErrorAction SilentlyContinue) -and -not (Get-Command npm -ErrorAction SilentlyContinue))
R "源码目录不可见" (-not (Test-Path "C:\Claude\agent-workspace"))

$setup = Get-ChildItem "C:\w4-release\PrismAgentDock-Setup-*-x64.exe" | Select-Object -First 1
R "安装器存在" ($null -ne $setup) $setup.Name
R "安装器哈希" $true (Get-FileHash $setup.FullName -Algorithm SHA256).Hash
$dir = "$env:LOCALAPPDATA\Programs\Prism 测试 目录"
$p = Start-Process $setup.FullName -ArgumentList "/S", "/D=$dir" -Wait -PassThru
R "静默安装（含空格/中文路径）" ($p.ExitCode -eq 0 -and (Test-Path "$dir\Prism AgentDock.exe")) "exit=$($p.ExitCode)"
$lnk = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Prism AgentDock.lnk"
R "开始菜单快捷方式" (Test-Path $lnk)

Invoke-Item $lnk
$win = $null
for ($i = 0; $i -lt 60 -and -not $win; $i++) { Start-Sleep 1; $win = Get-Process "Prism AgentDock" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq "Prism AgentDock" } }
R "从快捷方式启动并出现窗口" ($null -ne $win)
Start-Sleep 6
$db = "$env:APPDATA\Prism AgentDock\data\workspace.db"
R "本地服务启动并创建数据库（userData）" (Test-Path $db) $db
R "无命令行窗口" (-not (Get-Process conhost -ErrorAction SilentlyContinue | Where-Object { $_.Parent.ProcessName -eq "Prism AgentDock" }))
$log2 = "$env:APPDATA\Prism AgentDock\logs\desktop.log"
if (Test-Path $log2) { Copy-Item $log2 (Join-Path $out "desktop.log") }

Add-Type -AssemblyName System.Drawing
Add-Type 'using System;using System.Runtime.InteropServices;public class WS{[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out RECT r);public struct RECT{public int L,T,R,B;}}'
if ($win) {
  [WS]::SetForegroundWindow($win.MainWindowHandle) | Out-Null; Start-Sleep 1
  $r = New-Object WS+RECT; [WS]::GetWindowRect($win.MainWindowHandle, [ref]$r) | Out-Null
  $bmp = New-Object Drawing.Bitmap ([Math]::Max(1,$r.R-$r.L)), ([Math]::Max(1,$r.B-$r.T)); [Drawing.Graphics]::FromImage($bmp).CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size)
  $bmp.Save((Join-Path $out "first-launch.png"))
  $win.CloseMainWindow() | Out-Null
}
Start-Sleep 4
R "关闭窗口后无残留进程" (-not (Get-Process "Prism AgentDock" -ErrorAction SilentlyContinue))

Invoke-Item $lnk; Start-Sleep 10
R "第二次启动成功（数据已存在）" ($null -ne (Get-Process "Prism AgentDock" -ErrorAction SilentlyContinue | Where-Object MainWindowTitle))
Get-Process "Prism AgentDock" -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | ForEach-Object { $_.CloseMainWindow() | Out-Null }
Start-Sleep 4
$u = Start-Process "$dir\Uninstall Prism AgentDock.exe" -ArgumentList "/S" -Wait -PassThru; Start-Sleep 3
R "卸载后保留用户数据" (($u.ExitCode -eq 0) -and -not (Test-Path "$dir\Prism AgentDock.exe") -and (Test-Path $db))
Add-Content $log "DONE" -Encoding utf8
