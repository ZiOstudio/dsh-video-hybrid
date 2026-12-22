param(
  [string]$InstallPath = '',
  [switch]$Json,
  [switch]$ChatCutOnly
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

# ChatCut 是第一门槛：没装/没登录生成 MCP 启动器时，不进入硬件/依赖检测，更不下载安装。
function Get-ChatCutInfo {
  $mcp = if ($env:CHATCUT_MCP_CMD) { $env:CHATCUT_MCP_CMD } else { Join-Path $env:APPDATA 'ChatCut\chatcut-mcp.cmd' }
  $apps = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\ChatCut\ChatCut.exe'),
    (Join-Path $env:LOCALAPPDATA 'ChatCut\ChatCut.exe'),
    (Join-Path ${env:ProgramFiles} 'ChatCut\ChatCut.exe')
  )
  $appFound = @($apps | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) }).Count -gt 0
  $launcherFound = (Test-Path -LiteralPath $mcp -PathType Leaf)
  if ($launcherFound) {
    $status = 'ready'; $ready = $true
    $message = "已检测到 ChatCut MCP 启动器：$mcp（若刚安装/刚登录，建议先打开一次 ChatCut 确认可用）"
  } elseif ($appFound) {
    $status = 'needs-login'; $ready = $false
    $message = "发现 ChatCut 程序，但还没有本地 MCP 启动器 $mcp。请先打开 ChatCut Desktop、注册/登录免费账号并启动一次，再回来检测。"
  } else {
    $status = 'missing'; $ready = $false
    $message = "没有检测到 ChatCut Desktop。请先安装 ChatCut、注册/登录免费账号并打开一次（生成 $mcp），再回来检测；本仓库不附带 ChatCut，也不能用纯网页聊天替代。"
  }
  return [pscustomobject]@{ ready = $ready; status = $status; message = $message; launcherPath = $mcp; launcherFound = $launcherFound; appFound = $appFound }
}

$chatcut = Get-ChatCutInfo
if ($ChatCutOnly) {
  $ccNext = if ($chatcut.ready) { @('ChatCut 已就绪，可以继续做完整硬件/依赖检测：scripts\check-machine.ps1 -Json；仍先只报告，等用户同意再安装。') } else { @('先停：请用户按上面的说明安装/登录并启动 ChatCut Desktop；处理好后重新运行本只读检测，通过前不要做硬件检测或安装/下载。') }
  $ccOut = [ordered]@{
    schemaVersion = 1; product = $req.product; chatCutOnly = $true
    chatcutReady = [bool]$chatcut.ready; status = $chatcut.status; message = $chatcut.message
    launcherPath = $chatcut.launcherPath; launcherFound = $chatcut.launcherFound; appFound = $chatcut.appFound
    nextSteps = @($ccNext)
  }
  if ($Json) { $ccOut | ConvertTo-Json -Depth 6 } else { Write-Output ("ChatCut 先检 —— " + $(if ($chatcut.ready) { '已就绪' } else { '还没就绪，先别继续' })); Write-Output $chatcut.message; foreach ($s in $ccNext) { Write-Output "→ $s" } }
  exit 0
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

# 没有现成听写引擎时，按本机 CPU/内存挑轻量档：不默认推荐千问，不再让低配机先下 2.3GB。
$recTier = 'lite'; $recPreset = 'base'; $recModel = 'ggml-base-q5_1.bin'; $recBytes = 59707625; $recMB = 57; $recFile = 'ggml-base-q5_1.bin'
$recReason = "内存 $ramGB GB / $cores 核：低配或轻量档，推荐 whisper.cpp base q5_1（约 $recMB MB），先保证能跑；校对后再换大模型。"
if ($ramGB -ge 32 -and $cores -ge 12) {
  $recTier = 'performance'; $recPreset = 'large-v3-turbo'; $recFile = 'ggml-large-v3-turbo-q5_0.bin'; $recBytes = 574041195; $recMB = 547
  $recReason = "内存 $ramGB GB / $cores 核：高配档，推荐 whisper.cpp large-v3-turbo q5_0（约 $recMB MB），质量更好（CPU 听写会比小模型慢）。"
} elseif ($ramGB -ge 16 -and $cores -ge 6) {
  $recTier = 'balanced'; $recPreset = 'small'; $recFile = 'ggml-small-q5_1.bin'; $recBytes = 190085487; $recMB = 181
  $recReason = "内存 $ramGB GB / $cores 核：均衡档，推荐 whisper.cpp small q5_1（约 $recMB MB），比 base 更准、比 large 更轻。"
}
$recModel = $recFile
$modelRecommendation = [ordered]@{
  tier = $recTier
  engine = 'whisper-cpp'
  preset = $recPreset
  label = "whisper.cpp + $recFile"
  downloadMB = $recMB
  modelFile = $recFile
  modelBytes = $recBytes
  modelUrl = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$recFile"
  runtimeRelease = 'b5907'
  runtimeUrl = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip'
  runtimeMB = 9
  reason = $recReason
  note = '没有现成可用引擎时才推荐下载；已有千问/whisper.cpp/faster-whisper 直接复用。若想用千问或指定其它档位，安装时可传 -AsrPreset qwen3|base|small|large-v3-turbo。'
  alternatives = @(
    [ordered]@{ preset = 'base'; label = 'whisper.cpp base q5_1'; downloadMB = 57; fit = '低配/8GB 可跑，中文初稿较基础' },
    [ordered]@{ preset = 'small'; label = 'whisper.cpp small q5_1'; downloadMB = 181; fit = '16GB 日常均衡' },
    [ordered]@{ preset = 'large-v3-turbo'; label = 'whisper.cpp large-v3-turbo q5_0'; downloadMB = 547; fit = '32GB+ 多核，质量更好但更慢' },
    [ordered]@{ preset = 'qwen3'; label = 'Qwen3-ASR-1.7B + ForcedAligner'; downloadMB = 2300; fit = '已装过同款可复用；或显式要求千问（较吃内存/显存，但与实测基线一致）' }
  )
}

$nodeCmd = Get-CmdPath 'node'
$nodeCandidates = @()
if ($nodeCmd) { $nodeCandidates += $nodeCmd }
$portableNode = Join-Path $InstallPath 'deps\node\node.exe'
if (Test-Path -LiteralPath $portableNode -PathType Leaf) { $nodeCandidates += $portableNode }
$nodePath = $null; $nodeVersion = ''; $nodeOld = ''
foreach ($cand in $nodeCandidates) {
  try {
    $nv = (& $cand --version 2>$null | Select-Object -First 1)
    if ("$nv" -match '^v(\d+)') {
      if ([int]$Matches[1] -ge 22) { $nodePath = $cand; $nodeVersion = "$nv"; break } else { $nodeOld = "$nv" }
    }
  } catch {}
}
if ($nodePath) { Add-Check 'node' 'pass' 'Node.js 22+' "$nodeVersion（$nodePath；已有可用版本，不重下）" }
elseif ($nodeOld) { Add-Check 'node' 'installable' 'Node.js 22+' "已有 Node $nodeOld 低于 22；安装器会下载便携 Node 22（不覆盖系统 Node）" }
else { Add-Check 'node' 'installable' 'Node.js 22+' '未检测到 Node 22+；安装器会下载便携 Node 22' }

$ffCandidates = @()
if ($env:DSH_FFMPEG_PATH -and $env:DSH_FFPROBE_PATH) { $ffCandidates += @{ ff = $env:DSH_FFMPEG_PATH; fp = $env:DSH_FFPROBE_PATH } }
$pathFf = Get-CmdPath 'ffmpeg'; $pathFp = Get-CmdPath 'ffprobe'
if ($pathFf -and $pathFp) { $ffCandidates += @{ ff = $pathFf; fp = $pathFp } }
$depsFf = Join-Path $InstallPath 'deps\ffmpeg\bin\ffmpeg.exe'
$depsFp = Join-Path $InstallPath 'deps\ffmpeg\bin\ffprobe.exe'
if ((Test-Path -LiteralPath $depsFf) -and (Test-Path -LiteralPath $depsFp)) { $ffCandidates += @{ ff = $depsFf; fp = $depsFp } }
$ffChosen = $null; $ffVer = ''; $ffNoLibass = ''
foreach ($pair in $ffCandidates) {
  if (-not ((Test-Path -LiteralPath $pair.ff -PathType Leaf) -and (Test-Path -LiteralPath $pair.fp -PathType Leaf))) { continue }
  try {
    $vout = (& $pair.ff -version 2>$null | Out-String)
    if ($vout -match 'ffmpeg version\s+([^\s]+)') { $vv = $Matches[1] } else { $vv = '' }
    if ($vout -match '--enable-libass') { $ffChosen = $pair; $ffVer = $vv; break } elseif ($vv) { $ffNoLibass = $pair.ff }
  } catch {}
}
if ($ffChosen) { Add-Check 'ffmpeg' 'pass' 'ffmpeg + ffprobe' "已有 $ffVer，带 libass，可复用不重下（$($ffChosen.ff)；probe：$($ffChosen.fp)）" }
elseif ($ffNoLibass) { Add-Check 'ffmpeg' 'installable' 'ffmpeg + ffprobe' "已有 ffmpeg（$ffNoLibass）但不带 libass；本地兜底字幕要用完整版，安装器会准备自带完整版（也可 -FfmpegBin 指定已有目录）" }
else { Add-Check 'ffmpeg' 'installable' 'ffmpeg + ffprobe' '未检测到可用的 ffmpeg+ffprobe；安装器会下载带 libass 的完整版' }

# 本地听写引擎：交给统一适配层探测（千问 / whisper.cpp / faster-whisper 任一可用即可）；只有 Node 22+ 能跑探测脚本
$asrDiscovery = $null
if ($nodePath) {
  $discScript = Join-Path $repoRoot 'tools\video\asr\discover.mjs'
  if (Test-Path -LiteralPath $discScript) {
    $discArgs = @($discScript, '--json', '--install-root', $InstallPath)
    $existingCfgPath = Join-Path $InstallPath 'config.json'
    if (Test-Path -LiteralPath $existingCfgPath) { $discArgs += @('--config', $existingCfgPath) }
    try {
      $discRaw = (& $nodePath @discArgs 2>$null | Out-String)
      if ($LASTEXITCODE -eq 0 -and $discRaw.Trim()) { $asrDiscovery = $discRaw | ConvertFrom-Json }
    } catch { $asrDiscovery = $null }
  }
}
if ($asrDiscovery) {
  $availEngines = @($asrDiscovery.engines | Where-Object { $_.available })
  if ($availEngines.Count -gt 0) {
    $pickEngine = @($availEngines | Where-Object { $_.id -eq $asrDiscovery.selected }) | Select-Object -First 1
    $availNames = ($availEngines | ForEach-Object { $_.label }) -join '、'
    $pickDetail = if ($pickEngine) { "$($pickEngine.label)（$($pickEngine.detail)）" } else { $availNames }
    Add-Check 'asr' 'pass' '本地听写引擎' "已有可用引擎：$availNames；本次会选 $pickDetail，可复用不重下（不需要千问也可用）"
  } else {
    $engineReasons = ($asrDiscovery.engines | ForEach-Object { "$($_.id)：$($_.reason)" }) -join '；'
    Add-Check 'asr' 'installable' '本地听写引擎' "未检测到可用本地听写引擎（$engineReasons）；按本机配置推荐 $($modelRecommendation.label)（约 $($recMB) MB）；安装器默认装这个轻量推荐，不再默认下千问 2.3GB；也可显式 -AsrPreset qwen3"
  }
} elseif ($nodePath) {
  Add-Check 'asr' 'info' '本地听写引擎' '未找到 tools\video\asr\discover.mjs（仓库不完整？）；安装器会重新探测'
} else {
  Add-Check 'asr' 'info' '本地听写引擎' "需要 Node 22+ 才能探测已有千问/whisper.cpp/faster-whisper；若都没有，按硬件推荐 $($modelRecommendation.label)（约 $($recMB) MB）"
}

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

if ($chatcut.ready) { Add-Check 'chatcut' 'pass' 'ChatCut Desktop' $chatcut.message }
else { Add-Check 'chatcut' 'prerequisite' 'ChatCut Desktop' $chatcut.message }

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
if (-not $chatcut.ready) { [void]$next.Add('⛔ 先停：' + $chatcut.message + ' ChatCut 就绪并重新检测通过前，不要安装、不要下载依赖。') }
if ($verdict -eq 'unsupported') { [void]$next.Add('先不要安装：换一台符合 Windows 10/11 x64、≥8GB 内存、≥5GB 空余硬盘的电脑。') }
elseif ($verdict -eq 'limited') { [void]$next.Add('硬件可以尝试安装，但低于承诺线：预计只能用 CPU 听写、较慢，8GB 内存不保证流畅。') }
elseif ($chatcut.ready) { [void]$next.Add('硬件达到承诺线，可以运行仓库里的 scripts\install.ps1 安装。') }
else { [void]$next.Add('硬件检测已完成；先安装/登录 ChatCut Desktop，就绪后再运行 install.ps1。') }
foreach ($p in $prereq) { if ($p.id -ne 'chatcut') { [void]$next.Add("先处理前置条件：$($p.label)：$($p.detail)") } }
if ($installable.Count -gt 0 -and $chatcut.ready) { [void]$next.Add('安装器会自动准备：' + (($installable | ForEach-Object { $_.label }) -join '、') + "（已存在的兼容依赖会复用不重下；听写引擎缺省按本机配置推荐 $($modelRecommendation.label) 约 $recMB MB，只有你显式选 qwen3 才下约 2.3GB）") }
if ($verdict -ne 'unsupported' -and $chatcut.ready) { [void]$next.Add('安装完成后运行 doctor.mjs 和小样听写，才能确认显卡加速与 ChatCut 真正可用。') }
if ($verdict -ne 'unsupported' -and $chatcut.ready) { [void]$next.Add('宿主不限 DSH：Codex / Claude Code / WorkBuddy / 其他能读写本机文件并运行 PowerShell 的 Agent 都走同一套命令；豆包工作等没有标准 Skill 目录的，把工作区 AGENTS.md 和技能文件指给它读。') }

$report = [ordered]@{
  schemaVersion = 1
  product = $req.product
  generatedAt = (Get-Date).ToString('s')
  verdict = $verdict
  verdictLabel = $verdictLabel
  canInstall = ($verdict -ne 'unsupported')
  chatcutReady = [bool]$chatcut.ready
  readyToInstall = (($verdict -ne 'unsupported') -and $chatcut.ready)
  chatcut = $chatcut
  existingEngines = if ($asrDiscovery) { @($asrDiscovery.engines) } else { @() }
  modelRecommendation = $modelRecommendation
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
