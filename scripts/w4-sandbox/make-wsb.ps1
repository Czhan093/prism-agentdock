# 生成 W4.wsb：只读映射 release，读写映射输出目录；不映射源码。用法：powershell -File scripts\w4-sandbox\make-wsb.ps1
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$stage = Join-Path $root ".local\w4-sandbox"; $rel = Join-Path $stage "release"; $out = Join-Path $stage "out"
New-Item -ItemType Directory -Force $rel, $out | Out-Null
Copy-Item (Join-Path $root "release\PrismAgentDock-Setup-*-x64.exe") $rel -Force
Copy-Item (Join-Path $PSScriptRoot "check.ps1") $rel -Force
$wsb = @"
<Configuration>
  <Networking>Disable</Networking>
  <MappedFolders>
    <MappedFolder><HostFolder>$rel</HostFolder><SandboxFolder>C:\w4-release</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$out</HostFolder><SandboxFolder>C:\w4-out</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>powershell -NoProfile -ExecutionPolicy Bypass -File C:\w4-release\check.ps1</Command></LogonCommand>
</Configuration>
"@
$path = Join-Path $stage "W4.wsb"; Set-Content $path $wsb -Encoding utf8
"已生成：$path`n双击运行；完成后查看 $out\results.txt 与 first-launch.png"
