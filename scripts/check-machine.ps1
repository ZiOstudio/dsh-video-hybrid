param(
  [string]$InstallPath = '',
  [switch]$Json
)
# check-machine.ps1 —— 只读硬件/软件预检（不改系统、不安装、不上传）
# 给别人的 Agent：运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-machine.ps1 -Json`，
# 对照 requirements/hardware.json 把 verdict / blockers / prereqMissing 用大白话转告用户。
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$reqPath = Join-Path $repoRoot 'requirements\hardware.json'
$req = Get-Content -LiteralPath $reqPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $InstallPath) { $InstallPath = Join-Path $env:LOCALAPPDATA 'video-hybrid' }
$checks = New-Object System.Collections.ArrayList
function Add-Check([string]$id, [string]$state, [string]$label, [string]$detail) {
  [void]$checks.Add([pscustomobject]@{ id = $id; status = $state; label = $label; detail = $detail })
}
function Get-CmdPath([string]$name) {
  $c = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.Source } else { return $null }
}

$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
$cs = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue
$cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object {
  $vramGB = 0.0
  if ($_.AdapterRAM -and $_.AdapterRAM -gt 0) { $vramGB = [math]::Round([double]$_.AdapterRAM / 1GB, 2) }
  [pscustomobject]@{ name = [string]$_.Name; vendor = ''; reportedVramGB = $vramGB; vramSource = 'Win32_VideoController' }
})
# WMI 的 AdapterRAM 是 32 位字段，8GB/12GB 显卡会被截成 ~4GB；从显示适配器注册表读真实 64 位显存
$gpuReg = @()
$gpuRegPath = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
Get-ChildItem -LiteralPath $gpuRegPath -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\d{4}$' } | ForEach-Object {
  $rp = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
  if ($rp -and $rp.DriverDesc) {
    $qw = 0.0
    if ($rp.'HardwareInformation.qwMemorySize') { $qw = [double]$rp.'HardwareInformation.qwMemorySize' }
    elseif ($rp.'HardwareInformation.MemorySize') { $qw = [double]$rp.'HardwareInformation.MemorySize' }
    if ($qw -gt 0) { $gpuReg += [pscustomobject]@{ name = [string]$rp.DriverDesc; vramGB = [math]::Round($qw / 1GB, 2) } }
  }
}
$normalizedGpus = @()
foreach ($g in $gpus) {
  $hit = $gpuReg | Where-Object { $_.name -ieq $g.name } | Select-Object -First 1
  if (-not $hit) { $hit = $gpuReg | Where-Object { $_.name -like ('*' + $g.name + '*') -or $g.name -like ('*' + $_.name + '*') } | Select-Object -First 1 }
  if ($hit -and $hit.vramGB -gt $g.reportedVramGB) { $g.reportedVramGB = $hit.vramGB; $g.vramSource = 'registry' }
  $n = $g.name
  if ($n -match 'NVIDIA') { $g.vendor = 'nvidia' }
  elseif ($n -match 'AMD|Radeon|ATI') { $g.vendor = 'amd' }
  elseif ($n -match 'Intel') { $g.vendor = 'intel' }
  elseif ($n -match 'Microsoft|Basic Display|Remote|Virtual|Parsec|Citrix|VMware') { $g.vendor = 'virtual' }
  else { $g.vendor = 'other' }
  $normalizedGpus += $g
}
$gpus = $normalizedGpus
$vulkanRuntime = Test-Path -LiteralPath (Join-Path $env:SystemRoot 'System32\vulkan-1.dll')
$directmlRuntime = Test-Path -LiteralPath (Join-Path $env:SystemRoot 'System32\DirectML.dll')
$archRaw = [string]$env:PROCESSOR_ARCHITECTURE
$archAlt = [string]$env:PROCESSOR_ARCHITEW6432
$isArm = ($archRaw -eq 'ARM64') -or ($archAlt -eq 'ARM64') -or ($cpu -and ($cpu.Architecture -eq 12 -or $cpu.Architecture -eq 5))
$isX64 = ($archRaw -eq 'AMD64') -and (-not $isArm)
$ramGB = if ($cs) { [math]::Round([double]$cs.TotalPhysicalMemory / 1GB, 1) } else { 0 }
$cores = if ($cpu) { [int]$cpu.NumberOfCores } else { 0 }
$logical = if ($cpu) { [int]$cpu.NumberOfLogicalProcessors } else { 0 }
$osCaption = if ($os) { [string]$os.Caption } else { '' }
$osBuild = if ($os) { [string]$os.BuildNumber } else { '' }
$winOk = ($env:OS -eq 'Windows_NT') -and ($osCaption -match 'Windows (10|11)') -and (-not $isArm) -and $isX64

$driveFreeGB = $null
try {
  $root = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($InstallPath))
  $di = New-Object IO.DriveInfo($root)
  $driveFreeGB = [math]::Round([double]$di.AvailableFreeSpace / 1GB, 1)
} catch { $driveFreeGB = $null }

# ---- checks ----
if ($winOk) { Add-Check 'os' 'pass' '系统' "$osCaption ($archRaw, build $osBuild)" }
else { Add-Check 'os' 'fail' '系统' "只支持 Windows 10/11 x64；检测到 $osCaption / 架构 $archRaw (alt=$archAlt)" }

$minRam = [double]$req.minimum.ramGB
$expRam = [double]$req.experimental.ramGB
$minCores = [int]$req.minimum.cpuPhysicalCores
$minDisk = [double]$req.minimum.freeDiskGB
if ($ramGB -ge $minRam) { Add-Check 'ram' 'pass' '内存' "$ramGB GB（承诺线 $minRam GB）" }
elseif ($ramGB -ge $expRam) { Add-Check 'ram' 'warn' '内存' "$ramGB GB：低于承诺线 $([int]$minRam)GB，只算试验性（8GB 可能卡，不承诺流畅）" }
else { Add-Check 'ram' 'fail' '内存' "$ramGB GB：低于最低可运行 $([int]$expRam)GB" }

if ($cores -ge $minCores) { Add-Check 'cpu' 'pass' 'CPU' "$($cpu.Name.Trim())（$cores 核 / $logical 线程）" }
else { Add-Check 'cpu' 'warn' 'CPU' "$cores 核：低于建议 $minCores 核；听写可能很慢" }

if ($null -eq $driveFreeGB) { Add-Check 'disk' 'warn' '硬盘空余' "无法读取目标盘空余（$InstallPath）" }
elseif ($driveFreeGB -ge $minDisk) { Add-Check 'disk' 'pass' '硬盘空余' "$driveFreeGB GB（安装盘 $([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($InstallPath)))；长片素材另算）" }
elseif ($driveFreeGB -ge 5) { Add-Check 'disk' 'warn' '硬盘空余' "$driveFreeGB GB：低于建议 $([int]$minDisk)GB（模型约 2.3GB，素材/成片另需空间）" }
else { Add-Check 'disk' 'fail' '硬盘空余' "$driveFreeGB GB：不足安装所需（至少建议 $([int]$minDisk)GB）" }

$gpuLikely = $false
foreach ($g in $gpus) { if ($g.vendor -notin @('virtual', 'other') -and $g.reportedVramGB -ge [double]$req.gpuAcceleration.recommendedVramGB -and $vulkanRuntime) { $gpuLikely = $true } }
$gpuText = if ($gpus.Count -gt 0) { ($gpus | ForEach-Object { "$($_.name)（$($_.vendor)，约 $($_.reportedVramGB)GB 显存）" }) -join '；' } else { '未检测到独立/核显信息' }
if ($gpus.Count -gt 0) {
  $gpuState = if ($gpuLikely) { 'pass' } else { 'warn' }
  $rt = "Vulkan 运行库=$(if($vulkanRuntime){'在'}else{'未检测到'})，DirectML 运行库=$(if($directmlRuntime){'在'}else{'未检测到'})"
  if ($gpuLikely) { $gpuDetail = "$gpuText。$rt。估计可尝试显卡加速（NVIDIA/AMD/Intel 通用，不要求 CUDA；装完真实听写自动验证）" }
  else { $gpuDetail = "$gpuText。$rt。装完会自动试显卡，不行走 CPU（较慢但可用）" }
  Add-Check 'gpu' $gpuState '显卡（可选）' $gpuDetail
}

$nodeCmd = Get-CmdPath 'node'
$ffCmd = if ($env:DSH_FFMPEG_PATH) { $env:DSH_FFMPEG_PATH } else { Get-CmdPath 'ffmpeg' }
$ffprobeCmd = if ($env:DSH_FFPROBE_PATH) { $env:DSH_FFPROBE_PATH } else { Get-CmdPath 'ffprobe' }
if ($nodeCmd) { Add-Check 'node' 'pass' 'Node.js' "$(& $nodeCmd --version 2>$null)（$nodeCmd）" }
else { Add-Check 'node' 'installable' 'Node.js' '系统 PATH 没有 node；安装器会下载便携 Node 22' }
if ($ffCmd -and (Test-Path -LiteralPath $ffCmd)) { Add-Check 'ffmpeg' 'pass' 'ffmpeg' $ffCmd }
elseif ($ffCmd) { Add-Check 'ffmpeg' 'pass' 'ffmpeg' $ffCmd }
else { Add-Check 'ffmpeg' 'installable' 'ffmpeg' '未检测到；安装器会下载带 libass 的 ffmpeg+ffprobe' }

$qwenExe = Join-Path $InstallPath 'deps\qwen\Qwen3-ASR-Transcribe\transcribe.exe'
$qwenModel = Join-Path $InstallPath 'deps\qwen\Qwen3-ASR-Transcribe\model'
$qwenModels = @('qwen3_asr_encoder_frontend.int4.onnx','qwen3_asr_encoder_backend.int4.onnx','qwen3_asr_llm.q4_k.gguf','qwen3_aligner_encoder_frontend.int4.onnx','qwen3_aligner_encoder_backend.int4.onnx','qwen3_aligner_llm.q4_k.gguf')
$modelsMissing = @($qwenModels | Where-Object { -not (Test-Path -LiteralPath (Join-Path $qwenModel $_)) })
if ((Test-Path -LiteralPath $qwenExe) -and $modelsMissing.Count -eq 0) { Add-Check 'qwen' 'pass' '本地千问听写' "运行时与 6 个模型文件齐全（$qwenModel）" }
else { Add-Check 'qwen' 'installable' '本地千问听写' '尚未安装运行时/模型；首次需联网下载约 2.3GB（安装器自动做）' }

$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$agentsDetected = New-Object System.Collections.ArrayList
if (Test-Path -LiteralPath $dshHome) { [void]$agentsDetected.Add('DSH') }
foreach ($a in @(
  @{ id = 'Codex'; dir = (Join-Path $env:USERPROFILE '.codex') },
  @{ id = 'Claude Code'; dir = (Join-Path $env:USERPROFILE '.claude') },
  @{ id = 'WorkBuddy'; dir = (Join-Path $env:USERPROFILE '.workbuddy') }
)) { if (Test-Path -LiteralPath $a.dir) { [void]$agentsDetected.Add($a.id) } }
if ($agentsDetected.Count -gt 0) {
  Add-Check 'agents' 'pass' '已检测到的 Agent' (($agentsDetected -join '、') + '；任何能在本机读写文件并运行 PowerShell 的 Agent 都能用，不要求 DSH')
} else {
  Add-Check 'agents' 'info' 'Agent' '未检测到常见配置目录；不要求 DSH，任何能在本机读写文件并运行 PowerShell 的 Agent（Codex、Claude Code、WorkBuddy、Cursor、豆包工作等）都能用'
}

$mcp = if ($env:CHATCUT_MCP_CMD) { $env:CHATCUT_MCP_CMD } else { Join-Path $env:APPDATA 'ChatCut\chatcut-mcp.cmd' }
$chatcutApps = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\ChatCut\ChatCut.exe'),
  (Join-Path $env:LOCALAPPDATA 'ChatCut\ChatCut.exe'),
  (Join-Path ${env:ProgramFiles} 'ChatCut\ChatCut.exe')
)
$appFound = @($chatcutApps | Where-Object { Test-Path -LiteralPath $_ }).Count -gt 0
if (Test-Path -LiteralPath $mcp) { Add-Check 'chatcut' 'pass' 'ChatCut Desktop' "本地 MCP 启动器在：$mcp" }
elseif ($appFound) { Add-Check 'chatcut' 'prerequisite' 'ChatCut Desktop' '发现程序但还没有 MCP 启动器：请打开 ChatCut Desktop、登录免费账号一次后再跑检测' }
else { Add-Check 'chatcut' 'prerequisite' 'ChatCut Desktop' '未检测到 ChatCut；请先安装并登录免费账号（本安装器不附带 ChatCut）' }

# ---- verdict ----
$blocked = @($checks | Where-Object { $_.status -eq 'fail' })
$warned = @($checks | Where-Object { $_.status -eq 'warn' })
$prereq = @($checks | Where-Object { $_.status -eq 'prerequisite' })
$installable = @($checks | Where-Object { $_.status -eq 'installable' })
$verdict = 'ready'; $verdictLabel = '能装（达到承诺线）'
if ($blocked.Count -gt 0) { $verdict = 'unsupported'; $verdictLabel = '不适合装（低于底线或不支持的系统）' }
elseif ($warned.Count -gt 0) { $verdict = 'limited'; $verdictLabel = '勉强可试（低于推荐线，不承诺流畅）' }
if ($verdict -eq 'ready' -and ($prereq.Count -gt 0 -or $installable.Count -gt 0)) { $verdictLabel = '硬件达标，可安装（还有缺项/要下载的依赖，见下一步）' }

$next = New-Object System.Collections.ArrayList
if ($verdict -eq 'unsupported') { [void]$next.Add('先不要安装：换一台符合 Windows 10/11 x64、≥8GB 内存、≥5GB 空余硬盘的电脑。') }
elseif ($verdict -eq 'limited') { [void]$next.Add('可以尝试安装，但低于承诺线：预计只能用 CPU 听写、较慢，8GB 内存不保证流畅。') }
else { [void]$next.Add('硬件达到承诺线，可以运行仓库里的 scripts\install.ps1 安装。') }
foreach ($p in $prereq) { [void]$next.Add("先处理前置条件：$($p.label)：$($p.detail)") }
if ($installable.Count -gt 0) { [void]$next.Add('安装器会自动准备：' + (($installable | ForEach-Object { $_.label }) -join '、') + '（首次下载约 2.3GB，需要联网）') }
if ($verdict -ne 'unsupported') { [void]$next.Add('安装完成后运行 doctor.mjs 和小样听写，才能确认显卡加速与 ChatCut 真正可用。') }
if ($verdict -ne 'unsupported') { [void]$next.Add('宿主不限 DSH：Codex / Claude Code / WorkBuddy / 其他能读写本机文件并运行 PowerShell 的 Agent 都走同一套命令；豆包工作等没有标准 Skill 目录的，把工作区 AGENTS.md 和技能文件指给它读。') }

$report = [ordered]@{
  schemaVersion = 1
  product = $req.product
  generatedAt = (Get-Date).ToString('s')
  verdict = $verdict
  verdictLabel = $verdictLabel
  canInstall = ($verdict -ne 'unsupported')
  hardware = [ordered]@{
    osCaption = $osCaption; osBuild = $osBuild; architecture = $archRaw; isArm = [bool]$isArm
    cpu = if ($cpu) { [string]$cpu.Name.Trim() } else { '' }; physicalCores = $cores; logicalProcessors = $logical
    ramGB = $ramGB; gpu = $gpus; gpuAccelerationHint = if ($gpuLikely) { 'likely' } else { 'cpu-or-uncertain' }
    vulkanRuntime = [bool]$vulkanRuntime; directmlRuntime = [bool]$directmlRuntime
    installPath = $InstallPath; installDriveFreeGB = $driveFreeGB
  }
  checks = @($checks)
  blockers = @($blocked | ForEach-Object { "$($_.label)：$($_.detail)" })
  prerequisitesMissing = @($prereq | ForEach-Object { "$($_.label)：$($_.detail)" })
  installable = @($installable | ForEach-Object { $_.label })
  agentsDetected = @($agentsDetected)
  nextSteps = @($next)
}
if ($Json) { $report | ConvertTo-Json -Depth 8 }
else {
  Write-Output "video-hybrid 电脑预检 —— $verdictLabel"
  foreach ($c in $checks) {
    $mark = switch ($c.status) { 'pass' { '[OK]  ' } 'warn' { '[WARN]' } 'fail' { '[FAIL]' } 'installable' { '[下载]' } 'prerequisite' { '[缺]  ' } 'info' { '[提示]' } default { '[?]   ' } }
    Write-Output "$mark $($c.label)：$($c.detail)"
  }
  Write-Output ''
  foreach ($s in $next) { Write-Output "→ $s" }
}
