param(
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'video-hybrid'),
  [string]$SkillRoot = (Join-Path $env:USERPROFILE '.agents\skills'),
  [string]$ClaudeSkillRoot = (Join-Path $env:USERPROFILE '.claude\skills'),
  [string]$WorkBuddySkillRoot = (Join-Path $env:USERPROFILE '.workbuddy\skills'),
  [string]$Workspace = '',
  [string]$ArchiveRoot = '',
  [string]$FfmpegBin = '',
  [string]$QwenSourceDir = '',
[string]$NodeExe = '',
[string]$QwenDevice = '',
[string]$AsrPreset = '',
[string[]]$Agents = @('auto'),
  [switch]$Force,
  [switch]$CheckOnly,
  [switch]$Json
)
# install.ps1 —— video-hybrid Windows x64 安装器（不需要管理员；默认全装到当前用户目录）
# 只做：先确认 ChatCut 已就绪 → 复用已有可用依赖/按需下载 → 复制套件 → 写 config.json
#       → 安装技能到通用入口（DSH/Codex/Cursor 等共用）并按需装 Claude Code / WorkBuddy
#       → 建工作区 AGENTS.md + CLAUDE.md → 跑 doctor 体检。
# 不安装/不修改任何 Agent 与 ChatCut Desktop 本体，不读取或上传素材。
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$script:log = New-Object System.Collections.ArrayList
function Say([string]$msg) { [void]$script:log.Add($msg); if (-not $Json) { Write-Output $msg } }
function Fail([string]$msg) { throw $msg }
if ($CheckOnly) {
  & (Join-Path $PSScriptRoot 'check-machine.ps1') -InstallPath $InstallRoot -Json:$Json
  exit $LASTEXITCODE
}
try {
  if ($PSVersionTable.PSVersion.Major -lt 5) { Fail('需要 PowerShell 5.1 或更新版本。') }
  if ($env:OS -ne 'Windows_NT' -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { Fail('本套件只支持 Windows 10/11 x64；检测到非 x64 Windows。') }
  # 重跑安装器＝更新：未显式传的目录/设备/依赖优先沿用已有 config.json，避免更新时把自定义配置冲回默认值。
  $existingConfig = $null
  $existingConfigPath = Join-Path $InstallRoot 'config.json'
  if (Test-Path -LiteralPath $existingConfigPath) {
    try { $existingConfig = [IO.File]::ReadAllText($existingConfigPath, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $existingConfig = $null }
  }
  if (-not $Workspace) {
    if ($existingConfig -and $existingConfig.workspace) { $Workspace = [string]$existingConfig.workspace }
    else { $Workspace = Join-Path $env:USERPROFILE 'Documents\video-hybrid-workspace' }
  }
  if (-not $ArchiveRoot) {
    if ($existingConfig -and $existingConfig.archiveRoot) { $ArchiveRoot = [string]$existingConfig.archiveRoot }
    else { $ArchiveRoot = Join-Path $env:USERPROFILE 'Videos\video-hybrid' }
  }
  if (-not $QwenDevice) {
    if ($existingConfig -and $existingConfig.qwenDevice) { $QwenDevice = [string]$existingConfig.qwenDevice }
    else { $QwenDevice = 'auto' }
  }
  $QwenDevice = $QwenDevice.ToLower()
  if ($QwenDevice -notin @('auto', 'cpu', 'gpu')) { Fail "-QwenDevice 只能是 auto / cpu / gpu；收到：$QwenDevice" }
  $asrPresetReq = if ($AsrPreset) { $AsrPreset.Trim().ToLower() } else { 'auto' }
  if ($asrPresetReq -notin @('auto', 'base', 'small', 'large-v3-turbo', 'qwen3')) { Fail "-AsrPreset 只能是 auto / base / small / large-v3-turbo / qwen3；收到：$AsrPreset" }
  $req = Get-Content -LiteralPath (Join-Path $repoRoot 'requirements\hardware.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $precheck = & (Join-Path $PSScriptRoot 'check-machine.ps1') -InstallPath $InstallRoot -Json | ConvertFrom-Json
  if (-not $precheck.canInstall) { Fail(($precheck.blockers -join '；') + '（先解决硬件/系统问题再安装）') }
  Say "预检：$($precheck.verdictLabel)"
  $chatcutMcp = if ($env:CHATCUT_MCP_CMD) { $env:CHATCUT_MCP_CMD } else { Join-Path $env:APPDATA 'ChatCut\chatcut-mcp.cmd' }
  if (-not (Test-Path -LiteralPath $chatcutMcp -PathType Leaf)) {
    Fail "ChatCut Desktop 尚未就绪：没有找到本地 MCP 启动器 $chatcutMcp。请先安装 ChatCut Desktop、注册/登录免费账号并启动一次（生成该启动器），再重跑安装器。本次未复制套件、未下载任何依赖、未修改技能或工作区。"
  }
  Say "ChatCut 启动器已就绪：$chatcutMcp"

  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  . (Join-Path $PSScriptRoot 'download-utils.ps1')
  function Copy-Tree([string]$src, [string]$dst) {
    if (-not (Test-Path -LiteralPath $src)) { Fail "缺少安装源：$src（请完整解压仓库后重试）" }
    Ensure-Dir $dst
    Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force
  }

  # ---------- 1) 复制套件本体（不含 .git / tests 可选也复制） ----------
  Ensure-Dir $InstallRoot
  $sameRoot = ([IO.Path]::GetFullPath($repoRoot).TrimEnd('\') -ieq [IO.Path]::GetFullPath($InstallRoot).TrimEnd('\'))
  if (-not $sameRoot) {
    foreach ($part in @('tools', 'skills', 'docs', 'templates', 'requirements', 'scripts')) {
      $s = Join-Path $repoRoot $part
      if (Test-Path -LiteralPath $s) { Copy-Tree $s (Join-Path $InstallRoot $part) }
    }
    foreach ($f in @('README.md', 'LICENSE', 'AGENT_START_HERE.md', 'VERSION')) {
      $s = Join-Path $repoRoot $f
      if (Test-Path -LiteralPath $s) { Copy-Item -LiteralPath $s -Destination (Join-Path $InstallRoot $f) -Force }
    }
  }
  $toolsDir = Join-Path $InstallRoot 'tools\video'
  Say "套件位置：$InstallRoot"

  # ---------- 2) Node.js 22+（缺失/过旧则下载便携版到 deps\node） ----------
  function Get-NodeMajor([string]$exe) {
    try { $v = (& $exe --version 2>$null); if ($v -match '^v(\d+)') { return [int]$Matches[1] } } catch {}
    return 0
  }
  $node = $null
  if ($NodeExe) {
    if (-not (Test-Path -LiteralPath $NodeExe)) { Fail "-NodeExe 不存在：$NodeExe" }
    $node = (Resolve-Path -LiteralPath $NodeExe).Path
  }
  if (-not $node) {
    $c = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c -and (Get-NodeMajor $c.Source) -ge 22) { $node = $c.Source }
  }
  if (-not $node) {
    $portableNode = Join-Path $InstallRoot 'deps\node\node.exe'
    if (Test-Path -LiteralPath $portableNode) { $node = $portableNode }
  }
  if (-not $node -and $NodeExe -and (Get-NodeMajor $NodeExe) -lt 22) { Fail "-NodeExe 是旧版 Node（需要 22+）：$NodeExe" }
  if (-not $node) {
    Say '本机没有 Node 22+，下载便携版 Node（不解压到系统目录）…'
    $tmp = Join-Path $env:TEMP ("vh-node-" + [guid]::NewGuid().ToString('N'))
    Ensure-Dir $tmp
    try {
      $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 60
      $rel = $index | Where-Object { $_.lts -and ($_.files -contains 'win-x64-zip') } | Select-Object -First 1
      if (-not $rel) { Fail '拿不到 Node LTS 版本列表（nodejs.org）' }
      $ver = $rel.version
      $zip = Join-Path $tmp "node-$ver-win-x64.zip"
      Download-To "https://nodejs.org/dist/$ver/node-$ver-win-x64.zip" $zip
      Expand-Zip $zip (Join-Path $tmp 'x')
      $found = Get-ChildItem -LiteralPath (Join-Path $tmp 'x') -Recurse -Filter node.exe | Select-Object -First 1
      if (-not $found) { Fail '便携 Node 解压后找不到 node.exe' }
      $dstNode = Join-Path $InstallRoot 'deps\node'
      Ensure-Dir $dstNode
      Copy-Tree $found.DirectoryName $dstNode
      $node = Join-Path $dstNode 'node.exe'
    } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  }
  if ((Get-NodeMajor $node) -lt 22) { Fail "Node 版本低于 22：$node" }
  Say "Node：$node"

  # ---------- 3) ffmpeg + ffprobe（用已有或下载 gyan.dev essentials 完整构建） ----------
  $ffmpeg = $null; $ffprobe = $null
  if ($FfmpegBin) {
    $d = $FfmpegBin
    if (Test-Path -LiteralPath $d -PathType Leaf) { $d = Split-Path -Parent $d }
    $f1 = Join-Path $d 'ffmpeg.exe'; $f2 = Join-Path $d 'ffprobe.exe'
    if ((Test-Path -LiteralPath $f1) -and (Test-Path -LiteralPath $f2)) { $ffmpeg = $f1; $ffprobe = $f2 }
    else { Fail "-FfmpegBin 目录里要同时有 ffmpeg.exe 与 ffprobe.exe：$d" }
  }
  if (-not $ffmpeg -and $existingConfig -and $existingConfig.ffmpegPath -and $existingConfig.ffprobePath) {
    $oldFf = [string]$existingConfig.ffmpegPath; $oldFp = [string]$existingConfig.ffprobePath
    if ((Test-Path -LiteralPath $oldFf) -and (Test-Path -LiteralPath $oldFp)) {
      $ffmpeg = $oldFf; $ffprobe = $oldFp
      Say "复用已有 ffmpeg/ffprobe 配置：$ffmpeg"
    }
  }
  if (-not $ffmpeg) {
    $c1 = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    $c2 = Get-Command ffprobe.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c1 -and $c2) {
      $vout = (& $c1.Source -version 2>$null | Out-String)
      if ($vout -match '--enable-libass') { $ffmpeg = $c1.Source; $ffprobe = $c2.Source }
    }
  }
  if (-not $ffmpeg -and $env:DSH_FFMPEG_PATH -and $env:DSH_FFPROBE_PATH) {
    if ((Test-Path -LiteralPath $env:DSH_FFMPEG_PATH -PathType Leaf) -and (Test-Path -LiteralPath $env:DSH_FFPROBE_PATH -PathType Leaf)) {
      $vout = (& $env:DSH_FFMPEG_PATH -version 2>$null | Out-String)
      if ($vout -match '--enable-libass') { $ffmpeg = $env:DSH_FFMPEG_PATH; $ffprobe = $env:DSH_FFPROBE_PATH; Say "复用环境变量指定的 ffmpeg/ffprobe：$ffmpeg" }
    }
  }
  if (-not $ffmpeg) {
    $local = Join-Path $InstallRoot 'deps\ffmpeg\bin\ffmpeg.exe'
    if (Test-Path -LiteralPath $local) { $ffmpeg = $local; $ffprobe = Join-Path $InstallRoot 'deps\ffmpeg\bin\ffprobe.exe' }
  }
  if (-not $ffmpeg) {
    Say '下载 ffmpeg + ffprobe（gyan.dev essentials，带 libass）…'
    $tmp = Join-Path $env:TEMP ("vh-ff-" + [guid]::NewGuid().ToString('N'))
    Ensure-Dir $tmp
    try {
      $zip = Join-Path $tmp 'ffmpeg.zip'
      Download-To 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' $zip
      Expand-Zip $zip (Join-Path $tmp 'x')
      $f1 = Get-ChildItem -LiteralPath (Join-Path $tmp 'x') -Recurse -Filter ffmpeg.exe | Select-Object -First 1
      $f2 = Get-ChildItem -LiteralPath (Join-Path $tmp 'x') -Recurse -Filter ffprobe.exe | Select-Object -First 1
      if (-not $f1 -or -not $f2) { Fail 'ffmpeg 压缩包解压后找不到 ffmpeg.exe/ffprobe.exe' }
      $dst = Join-Path $InstallRoot 'deps\ffmpeg\bin'
      Ensure-Dir $dst
      Copy-Item -LiteralPath $f1.FullName -Destination (Join-Path $dst 'ffmpeg.exe') -Force
      Copy-Item -LiteralPath $f2.FullName -Destination (Join-Path $dst 'ffprobe.exe') -Force
      $ffmpeg = Join-Path $dst 'ffmpeg.exe'; $ffprobe = Join-Path $dst 'ffprobe.exe'
    } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  }
  Say "ffmpeg：$ffmpeg"

  # ---------- 4) 本地千问听写（运行时 + 6 个模型文件，总计约 2.3GB） ----------
  $modelFiles = @('qwen3_asr_encoder_frontend.int4.onnx','qwen3_asr_encoder_backend.int4.onnx','qwen3_asr_llm.q4_k.gguf','qwen3_aligner_encoder_frontend.int4.onnx','qwen3_aligner_encoder_backend.int4.onnx','qwen3_aligner_llm.q4_k.gguf')
  $qwenExe = $null; $qwenModelDir = $null
  function Find-CompleteQwen([string]$candidate) {
    if (-not $candidate) { return $null }
    if (-not (Test-Path -LiteralPath $candidate)) { return $null }
    $cp = (Resolve-Path -LiteralPath $candidate).Path
    if (Test-Path -LiteralPath $cp -PathType Leaf) { $cp = Split-Path -Parent $cp }
    if (Test-Path -LiteralPath (Join-Path $cp 'transcribe.exe') -PathType Leaf) { $rtDir = $cp } else { $rtDir = Join-Path $cp 'Qwen3-ASR-Transcribe' }
    $exeCand = Join-Path $rtDir 'transcribe.exe'; $mdCand = Join-Path $rtDir 'model'
    if (-not (Test-Path -LiteralPath $exeCand -PathType Leaf)) { return $null }
    $missingCand = @($modelFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $mdCand $_) -PathType Leaf) })
    if ($missingCand.Count -gt 0) { return $null }
    return [pscustomobject]@{ exe = $exeCand; modelDir = $mdCand }
  }
  if ($QwenSourceDir) {
    $src = (Resolve-Path -LiteralPath $QwenSourceDir).Path
    if (Test-Path -LiteralPath (Join-Path $src 'transcribe.exe')) { $rt = $src } else { $rt = Join-Path $src 'Qwen3-ASR-Transcribe' }
    if (-not (Test-Path -LiteralPath (Join-Path $rt 'transcribe.exe'))) { Fail "-QwenSourceDir 找不到 transcribe.exe（应在 ...\\Qwen3-ASR-Transcribe\\ 或其上级）：$QwenSourceDir" }
    $qwenExe = Join-Path $rt 'transcribe.exe'; $qwenModelDir = Join-Path $rt 'model'
  }
  if (-not $qwenExe -and $existingConfig -and $existingConfig.qwenExe -and $existingConfig.qwenModelDir) {
    $oldQe = [string]$existingConfig.qwenExe; $oldQm = [string]$existingConfig.qwenModelDir
    $oldQmMissing = @($modelFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $oldQm $_)) })
    if ((Test-Path -LiteralPath $oldQe) -and $oldQmMissing.Count -eq 0) {
      $qwenExe = $oldQe; $qwenModelDir = $oldQm
      Say "复用已有本地千问配置：$qwenExe"
    }
  }
  if (-not $qwenExe -and $existingConfig -and $existingConfig.qwenRoot) {
    $hit = Find-CompleteQwen ([string]$existingConfig.qwenRoot)
    if ($hit) { $qwenExe = $hit.exe; $qwenModelDir = $hit.modelDir; Say "复用已有本地千问目录：$qwenExe" }
  }
  if (-not $qwenExe) {
    foreach ($qenv in @($env:VIDEO_HYBRID_QWEN_ROOT, $env:VIDEO_HYBRID_QWEN_EXE)) {
      if (-not $qenv) { continue }
      $hit = Find-CompleteQwen $qenv
      if ($hit) { $qwenExe = $hit.exe; $qwenModelDir = $hit.modelDir; Say "复用环境变量指定的本地千问运行时与模型：$qwenExe"; break }
    }
  }
  if (-not $qwenExe) {
    $qwenAuto = @(
      (Join-Path $InstallRoot 'deps\qwen'),
      (Join-Path $env:LOCALAPPDATA 'video-hybrid\deps\qwen')
    )
    foreach ($qc in $qwenAuto) {
      $hit = Find-CompleteQwen $qc
      if ($hit) { $qwenExe = $hit.exe; $qwenModelDir = $hit.modelDir; Say "复用已有本地千问运行时与 6 个模型文件：$qwenExe"; break }
    }
  }
  if ($qwenExe -and -not (@($modelFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $qwenModelDir $_)) }).Count -eq 0)) {
    if ($QwenSourceDir) { Fail "-QwenSourceDir 的 model 目录缺模型文件：$qwenModelDir" }
    $qwenExe = $null; $qwenModelDir = $null
  }
  # 先让统一适配层盘点：已有 whisper.cpp / faster-whisper 可用就不下载默认千问；千问本身已有也在候选里
  $discScript = Join-Path $InstallRoot 'tools\video\asr\discover.mjs'
  if (-not (Test-Path -LiteralPath $discScript)) { $discScript = Join-Path $repoRoot 'tools\video\asr\discover.mjs' }
  $discArgs = @($discScript, '--json', '--install-root', $InstallRoot)
  if (Test-Path -LiteralPath $existingConfigPath) { $discArgs += @('--config', $existingConfigPath) }
  if ($qwenExe) { $discArgs += @('--qwen-exe', $qwenExe, '--qwen-model-dir', $qwenModelDir) }
  $disc = $null
  try {
    $discRaw = (& $node @discArgs 2>$null | Out-String)
    if ($LASTEXITCODE -eq 0 -and $discRaw.Trim()) { $disc = $discRaw | ConvertFrom-Json }
  } catch { $disc = $null }
  $selectedEngine = if ($disc -and $disc.selected) { @($disc.engines | Where-Object { $_.id -eq $disc.selected }) | Select-Object -First 1 } else { $null }
  $usingOtherAsr = [bool]($selectedEngine -and $selectedEngine.id -ne 'qwen3')
  if ($usingOtherAsr) {
    Say "复用已有本地听写引擎：$($selectedEngine.label)（$($selectedEngine.detail)）；不下载默认千问模型"
  }
  # 没有现成引擎时：按 check-machine 的硬件推荐下载轻量 whisper.cpp（低配 base/均衡 small/高配 large-v3-turbo），不再默认下千问 2.3GB；显式 -AsrPreset qwen3 才走千问。
  if (-not $usingOtherAsr -and -not $qwenExe -and $asrPresetReq -ne 'qwen3') {
    $chosenPreset = if ($asrPresetReq -ne 'auto') { $asrPresetReq } else { [string]$precheck.modelRecommendation.preset }
    $wmap = @{
      'base' = @{ file = 'ggml-base-q5_1.bin'; url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin'; mb = 57; minBytes = 50000000 }
      'small' = @{ file = 'ggml-small-q5_1.bin'; url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin'; mb = 181; minBytes = 180000000 }
      'large-v3-turbo' = @{ file = 'ggml-large-v3-turbo-q5_0.bin'; url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin'; mb = 547; minBytes = 550000000 }
    }
    if (-not $wmap.ContainsKey($chosenPreset)) { Fail "不认识的 whisper.cpp 模型档位：$chosenPreset（可选 base / small / large-v3-turbo / qwen3）" }
    $wm = $wmap[$chosenPreset]
    Say "未发现可用本地听写引擎；按本机配置推荐 whisper.cpp + $($wm.file)（约 $($wm.mb) MB，不再默认下载千问 2.3GB）…"
    $wtmp = Join-Path $env:TEMP ("vh-whisper-" + [guid]::NewGuid().ToString('N'))
    Ensure-Dir $wtmp
    try {
      $wzip = Join-Path $wtmp 'whisper-bin-x64.zip'
      Download-To 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip' $wzip
      $wx = Join-Path $wtmp 'runtime'
      Expand-Zip $wzip $wx
      $wcli = Get-ChildItem -LiteralPath $wx -Recurse -Filter 'whisper-cli.exe' | Select-Object -First 1
      if (-not $wcli) { $wcli = Get-ChildItem -LiteralPath $wx -Recurse -Filter 'main.exe' | Select-Object -First 1 }
      if (-not $wcli) { Fail 'whisper.cpp 压缩包解压后找不到 whisper-cli.exe / main.exe' }
      $binDst = Join-Path $InstallRoot 'deps\whisper-cpp\bin'
      Ensure-Dir $binDst
      Copy-Item -Path (Join-Path $wcli.DirectoryName '*') -Destination $binDst -Recurse -Force
      $modelDstDir = Join-Path $InstallRoot 'models\whisper-cpp'
      Ensure-Dir $modelDstDir
      $modelDst = Join-Path $modelDstDir $wm.file
      Download-To $wm.url $modelDst
      $gotLen = (Get-Item -LiteralPath $modelDst).Length
      if ($gotLen -lt $wm.minBytes) { Remove-Item -LiteralPath $modelDst -Force -ErrorAction SilentlyContinue; Fail "whisper.cpp 模型下载不完整：$gotLen 字节（预期约 $($wm.mb) MB）：$($wm.url)" }
      $wf = Join-Path $binDst $wcli.Name
      $selectedEngine = [pscustomobject]@{ id = 'whisper-cpp'; label = "whisper.cpp + $($wm.file)"; detail = "$wf + $modelDst"; exe = $wf; model = $modelDst; available = $true }
      $usingOtherAsr = $true
      Say "已安装推荐听写引擎：whisper.cpp（$wf） + 模型（$modelDst，$([math]::Round($gotLen / 1MB, 1)) MB）"
    } finally { Remove-Item -LiteralPath $wtmp -Recurse -Force -ErrorAction SilentlyContinue }
  }
  if (-not $usingOtherAsr -and -not $qwenExe) {
    Say '下载 Qwen3-ASR-1.7B + ForcedAligner 模型与预编译运行时（约 2.3GB，请耐心等）…'
    $dl = Join-Path $InstallRoot 'deps\_downloads'
    $tmp = Join-Path $env:TEMP ("vh-qwen-" + [guid]::NewGuid().ToString('N'))
    Ensure-Dir $dl; Ensure-Dir $tmp
    try {
      $base = 'https://github.com/HaujetZhao/Qwen3-ASR-GGUF/releases/download'
      $rtZip = Join-Path $dl 'Qwen3-ASR-Transcribe-20260223.zip'
      $asrZip = Join-Path $dl 'Qwen3-ASR-1.7B-gguf.zip'
      $alignZip = Join-Path $dl 'Qwen3-ForceAligner-0.6B-gguf.zip'
      Get-OrDownload-Zip "$base/v0.1/Qwen3-ASR-Transcribe-20260223.zip" $rtZip
      Get-OrDownload-Zip "$base/models/Qwen3-ASR-1.7B-gguf.zip" $asrZip
      Get-OrDownload-Zip "$base/models/Qwen3-ForceAligner-0.6B-gguf.zip" $alignZip
      # 先解压运行时，找到 transcribe.exe 所在目录
      $exDir = Join-Path $tmp 'runtime'
      Expand-Zip $rtZip $exDir
      $exeFound = Get-ChildItem -LiteralPath $exDir -Recurse -Filter transcribe.exe | Select-Object -First 1
      if (-not $exeFound) { Fail '运行时压缩包里找不到 transcribe.exe' }
      $std = Join-Path $InstallRoot 'deps\qwen\Qwen3-ASR-Transcribe'
      Ensure-Dir $std
      Copy-Item -Path (Join-Path $exeFound.DirectoryName '*') -Destination $std -Recurse -Force
      Ensure-Dir (Join-Path $std 'model')
      # 模型两个包分别解压，把六个目标文件收进 model
      foreach ($z in @($asrZip, $alignZip)) {
        $mx = Join-Path $tmp ([IO.Path]::GetFileNameWithoutExtension($z))
        Expand-Zip $z $mx
        foreach ($want in $modelFiles) {
          $hit = Get-ChildItem -LiteralPath $mx -Recurse -Filter $want -File | Select-Object -First 1
          if ($hit) { Copy-Item -LiteralPath $hit.FullName -Destination (Join-Path $std 'model' $want) -Force }
        }
        Remove-Item -LiteralPath $mx -Recurse -Force -ErrorAction SilentlyContinue
      }
      $missing = @($modelFiles | Where-Object { -not (Test-Path -LiteralPath (Join-Path $std 'model' $_) ) })
      if ($missing.Count -gt 0) { Fail ('模型包解压后仍缺：' + ($missing -join '、') + '（可手动从上游 release 下载后重试）') }
      $qwenExe = Join-Path $std 'transcribe.exe'
      $qwenModelDir = Join-Path $std 'model'
    } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  }
  if (-not $usingOtherAsr) {
    Say "本地千问：$qwenExe"
    Say "模型目录：$qwenModelDir"
    $qwenRoot = Split-Path -Parent $qwenExe
  }

  # ---------- 5) 写 config.json ----------
  Ensure-Dir $ArchiveRoot
  $config = [ordered]@{
    schemaVersion = 1
    asrEngine = $(if ($usingOtherAsr) { [string]$selectedEngine.id } else { 'qwen3' })
    workspace = [IO.Path]::GetFullPath($Workspace)
    archiveRoot = [IO.Path]::GetFullPath($ArchiveRoot)
    ffmpegPath = [IO.Path]::GetFullPath($ffmpeg)
    ffprobePath = [IO.Path]::GetFullPath($ffprobe)
  }
  if ($usingOtherAsr) {
    if ($selectedEngine.id -eq 'whisper-cpp') {
      $config.whisperCppBin = [IO.Path]::GetFullPath($selectedEngine.exe)
      $config.whisperCppModel = [IO.Path]::GetFullPath($selectedEngine.model)
    } elseif ($selectedEngine.id -eq 'faster-whisper') {
      $config.fasterWhisperPython = [IO.Path]::GetFullPath($selectedEngine.python)
      $config.fasterWhisperModel = [IO.Path]::GetFullPath($selectedEngine.model)
      $config.fasterWhisperDevice = $(if ($selectedEngine.device) { [string]$selectedEngine.device } else { 'auto' })
    }
  } else {
    $config.qwenRoot = [IO.Path]::GetFullPath($qwenRoot)
    $config.qwenExe = [IO.Path]::GetFullPath($qwenExe)
    $config.qwenModelDir = [IO.Path]::GetFullPath($qwenModelDir)
    $config.qwenDevice = $QwenDevice
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText((Join-Path $InstallRoot 'config.json'), ($config | ConvertTo-Json -Depth 5), $utf8NoBom)

  # ---------- 6) 安装 DSH 技能（把占位符替换为本机真实路径） ----------
  $skillSrc = Join-Path $InstallRoot 'skills\video-hybrid\SKILL.md'
  if (-not (Test-Path -LiteralPath $skillSrc)) { $skillSrc = Join-Path $repoRoot 'skills\video-hybrid\SKILL.md' }
  $verFile = Join-Path $InstallRoot 'VERSION'
  if (-not (Test-Path -LiteralPath $verFile)) { $verFile = Join-Path $repoRoot 'VERSION' }
  $kitVersion = if (Test-Path -LiteralPath $verFile) { ([IO.File]::ReadAllText($verFile, $utf8NoBom)).Trim() } else { '1.11.0' }
  $skillText = [IO.File]::ReadAllText($skillSrc, $utf8NoBom)
  $skillText = $skillText.Replace('{{NODE_EXE}}', $node).Replace('{{TOOLS_DIR}}', $toolsDir).Replace('{{ARCHIVE_ROOT}}', $config.archiveRoot).Replace('{{WORKSPACE}}', [IO.Path]::GetFullPath($Workspace)).Replace('{{VERSION}}', $kitVersion)
  # 通用入口：DSH、Codex、Cursor、Copilot、Gemini CLI、OpenCode 等共用 ~/.agents/skills
  $agentList = @($Agents | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })
  if ($agentList.Count -eq 0) { $agentList = @('auto') }
  $allowedAgents = @('auto', 'generic', 'dsh', 'codex', 'claude', 'workbuddy')
  foreach ($a in $agentList) { if ($a -notin $allowedAgents) { Fail "-Agents 不认识 $a；可选 auto / generic / dsh / codex / claude / workbuddy（逗号分隔，如 claude,workbuddy）" } }
  $detectClaude = ($agentList -contains 'auto') -and (Test-Path -LiteralPath (Join-Path $env:USERPROFILE '.claude'))
  $detectWorkBuddy = ($agentList -contains 'auto') -and (Test-Path -LiteralPath (Join-Path $env:USERPROFILE '.workbuddy'))
  $wantClaude = ($agentList -contains 'claude') -or $detectClaude
  $wantWorkBuddy = ($agentList -contains 'workbuddy') -or $detectWorkBuddy
  $installedSkills = New-Object System.Collections.ArrayList
  function Install-SkillCopy([string]$root, [string]$label) {
    $skillDir = Join-Path $root 'video-hybrid'
    Ensure-Dir $skillDir
    $target = Join-Path $skillDir 'SKILL.md'
    if (Test-Path -LiteralPath $target) { Copy-Item -LiteralPath $target -Destination ($target + '.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -Force }
    [IO.File]::WriteAllText($target, $skillText, $utf8NoBom)
    [void]$installedSkills.Add([ordered]@{ agent = $label; path = $target })
    Say "技能（$label）：$target" | Out-Null
    return $target
  }
  $skillTarget = Install-SkillCopy $SkillRoot '通用入口：DSH / Codex / Cursor / Copilot / Gemini CLI 等'
  if ($wantClaude) { [void](Install-SkillCopy $ClaudeSkillRoot 'Claude Code') }
  if ($wantWorkBuddy) { [void](Install-SkillCopy $WorkBuddySkillRoot 'WorkBuddy') }

  # 配套独立技能 chatcut-explainer-anim：自带脚本/母版；每个启用的 Agent skills 根都装一份，可脱离 video-hybrid 单独使用
  $animSrc = Join-Path $InstallRoot 'skills\chatcut-explainer-anim'
  if (-not (Test-Path -LiteralPath (Join-Path $animSrc 'SKILL.md'))) { $animSrc = Join-Path $repoRoot 'skills\chatcut-explainer-anim' }
  if (-not (Test-Path -LiteralPath (Join-Path $animSrc 'SKILL.md'))) { Fail '缺少 skills\chatcut-explainer-anim\SKILL.md（讲解动画配套技能），请用完整仓库重新安装' }
  function Install-AnimSkillCopy([string]$root, [string]$label) {
    $animDir = Join-Path $root 'chatcut-explainer-anim'
    Ensure-Dir $animDir
    $target = Join-Path $animDir 'SKILL.md'
    if (Test-Path -LiteralPath $target) { Copy-Item -LiteralPath $target -Destination ($target + '.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -Force }
    Copy-Item -Path (Join-Path $animSrc '*') -Destination $animDir -Recurse -Force
    $animText = ([IO.File]::ReadAllText((Join-Path $animSrc 'SKILL.md'), $utf8NoBom)).Replace('{{VERSION}}', $kitVersion)
    [IO.File]::WriteAllText($target, $animText, $utf8NoBom)
    [void]$installedSkills.Add([ordered]@{ agent = "$label · 讲解动画"; path = $target; kind = 'companion' })
    Say "配套技能（$label）：$target" | Out-Null
    return $target
  }
  $animSkillTarget = Install-AnimSkillCopy $SkillRoot '通用入口：DSH / Codex / Cursor / Copilot / Gemini CLI 等'
  if ($wantClaude) { [void](Install-AnimSkillCopy $ClaudeSkillRoot 'Claude Code') }
  if ($wantWorkBuddy) { [void](Install-AnimSkillCopy $WorkBuddySkillRoot 'WorkBuddy') }

  # ---------- 7) 建专用工作区（已有别人的 AGENTS.md/CLAUDE.md 保留原文，以带标记的块追加/更新） ----------
  Ensure-Dir $Workspace
  $agentsTpl = Join-Path $InstallRoot 'templates\AGENTS.md'
  if (-not (Test-Path -LiteralPath $agentsTpl)) { $agentsTpl = Join-Path $repoRoot 'templates\AGENTS.md' }
  $agentsText = [IO.File]::ReadAllText($agentsTpl, $utf8NoBom)
  $agentsText = $agentsText.Replace('{{TOOLS_DIR}}', $toolsDir).Replace('{{ARCHIVE_ROOT}}', $config.archiveRoot).Replace('{{NODE_EXE}}', $node).Replace('{{WORKSPACE}}', [IO.Path]::GetFullPath($Workspace)).Replace('{{SKILL_FILE}}', $skillTarget)
  $ruleStart = '<!-- video-hybrid:start -->'
  $ruleEnd = '<!-- video-hybrid:end -->'
  $ruleBlock = $ruleStart + "`n" + $agentsText.TrimEnd() + "`n" + $ruleEnd
  $workspaceRules = @()
  foreach ($ruleName in @('AGENTS.md', 'CLAUDE.md')) {
    $ruleTarget = Join-Path $Workspace $ruleName
    $oldText = if (Test-Path -LiteralPath $ruleTarget) { [IO.File]::ReadAllText($ruleTarget, [Text.Encoding]::UTF8) } else { $null }
    if ($null -eq $oldText -or [string]::IsNullOrWhiteSpace($oldText)) {
      $newText = $ruleBlock
    } elseif ($oldText -eq $ruleBlock -or $oldText -eq $agentsText) {
      $newText = $oldText
    } elseif ($oldText.Contains($ruleStart) -and $oldText.Contains($ruleEnd)) {
      $sIdx = $oldText.IndexOf($ruleStart); $eIdx = $oldText.IndexOf($ruleEnd, $sIdx)
      if ($eIdx -gt $sIdx) { $newText = $oldText.Substring(0, $sIdx) + $ruleBlock + $oldText.Substring($eIdx + $ruleEnd.Length) }
      else { $newText = $oldText.TrimEnd() + "`n`n" + $ruleBlock + "`n" }
    } elseif ($oldText -match '^# 剪辑工作区 —' -and $oldText.Contains('video-hybrid')) {
      # 认得出是本套件旧版生成的独立规则（v1.0/v1.1），整体升级成带标记块
      $newText = $ruleBlock
    } else {
      # 别人的工作区规则：原文一个字节不动，只追加带标记的 video-hybrid 段落
      $newText = $oldText.TrimEnd() + "`n`n" + $ruleBlock + "`n"
    }
    if ($newText -ne $oldText) {
      if ($null -ne $oldText) {
        Copy-Item -LiteralPath $ruleTarget -Destination ($ruleTarget + '.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -Force
      }
      [IO.File]::WriteAllText($ruleTarget, $newText, $utf8NoBom)
    }
    $workspaceRules += $ruleTarget
    Say "工作区规则：$ruleTarget"
  }
  # 新手完整样式流程卡：装进工作区，跟技能/规则一起生效；已有内容不同先备份
  $flowTpl = Join-Path $InstallRoot 'templates\BEGINNER_STYLE_FLOW.md'
  if (-not (Test-Path -LiteralPath $flowTpl)) { $flowTpl = Join-Path $repoRoot 'templates\BEGINNER_STYLE_FLOW.md' }
  if (-not (Test-Path -LiteralPath $flowTpl)) { Fail '缺少 templates\BEGINNER_STYLE_FLOW.md（新手流程卡），请用完整仓库重新安装' }
  $flowText = [IO.File]::ReadAllText($flowTpl, $utf8NoBom)
  $flowTarget = Join-Path $Workspace '新手完整样式流程.md'
  $oldFlow = if (Test-Path -LiteralPath $flowTarget) { [IO.File]::ReadAllText($flowTarget, [Text.Encoding]::UTF8) } else { $null }
  if ($oldFlow -ne $flowText) {
    if ($null -ne $oldFlow) { Copy-Item -LiteralPath $flowTarget -Destination ($flowTarget + '.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -Force }
    [IO.File]::WriteAllText($flowTarget, $flowText, $utf8NoBom)
  }
  Say "新手流程卡：$flowTarget"

  # ---------- 8) doctor 体检 ----------
  $env:VIDEO_HYBRID_CONFIG = Join-Path $InstallRoot 'config.json'
  $env:VIDEO_HYBRID_SKILL_PATH = $skillTarget
  Say ''
  Say '—— 安装完成，开始体检 ——'
  $docOut = & $node (Join-Path $toolsDir 'doctor.mjs') 2>&1
  $docCode = $LASTEXITCODE
  if (-not $Json) { $docOut | ForEach-Object { Write-Output $_ } }
  Say ''
  if ($docCode -eq 0) {
    Say "安装成功。下一步：先看 $flowTarget（新手默认只停第4校字幕、第6 ChatCut包装），再用你的 Agent（DSH / Codex / Claude Code / WorkBuddy / 其他能读写本机文件的 Agent）打开工作区 $Workspace，说「剪一下」，按提示做。"
  } else {
    Say "套件已安装，但体检还有未通过项（见上）。补齐后重跑：`"$node`" `"$toolsDir\doctor.mjs`""
  }
  if ($Json) {
    [ordered]@{ ok = ($docCode -eq 0); installRoot = $InstallRoot; skill = $skillTarget; animSkill = $animSkillTarget; skills = @($installedSkills); agentsRequested = @($agentList); workspace = $Workspace; workspaceRules = @($workspaceRules); beginnerGuide = $flowTarget; archiveRoot = $config.archiveRoot; config = $config; doctorExit = $docCode; log = @($script:log) } | ConvertTo-Json -Depth 8
  }
  exit $docCode
} catch {
  $msg = $_.Exception.Message
  if ($Json) { [ordered]@{ ok = $false; error = $msg; log = @($script:log) } | ConvertTo-Json -Depth 6 } else { Write-Error $msg }
  exit 1
}
