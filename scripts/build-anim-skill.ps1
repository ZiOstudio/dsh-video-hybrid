param(
  [string]$Version = '',
  [string]$OutDir = ''
)
# build-anim-skill.ps1 —— 打包可单独分享的 chatcut-explainer-anim 技能 zip（发布资产）
# 输入：skills\chatcut-explainer-anim\*（SKILL/README/LICENSE/scripts/library/references）+ VERSION
# 输出：dist\chatcut-explainer-anim-v<Version>.zip；stdout JSON {ok,version,zip,bytes,sha256,files}
# 只做：复制到临时 stage → 替换 SKILL.md 的 {{VERSION}} → 检查无未替换占位符/所需成员齐全 → Compress-Archive → 清理 stage。
# 不改源码、不调用网络、不含任何用户素材/字幕/成片。
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not $Version) { $Version = ([IO.File]::ReadAllText((Join-Path $repoRoot 'VERSION'), [Text.Encoding]::UTF8)).Trim() }
if (-not $Version -or $Version -notmatch '^\d+\.\d+\.\d+$') { Write-Error "无效版本号：$Version"; exit 1 }
if (-not $OutDir) { $OutDir = Join-Path $repoRoot 'dist' }
$src = Join-Path $repoRoot 'skills\chatcut-explainer-anim'
if (-not (Test-Path -LiteralPath (Join-Path $src 'SKILL.md'))) { Write-Error "缺技能源：$src"; exit 1 }
foreach ($rel in @('README.md', 'LICENSE', 'scripts\anim-insert.mjs', 'scripts\chatcut-mcp.mjs', 'scripts\chatcut-paginate.mjs', 'library\concept-ready.html', 'library\concept-trial.html', 'library\concept-fear.html', 'library\concept-three-start.html', 'references\ATTRIBUTION.md')) {
  if (-not (Test-Path -LiteralPath (Join-Path $src $rel))) { Write-Error "缺分享包成员：$rel"; exit 1 }
}
$stageRoot = Join-Path ([IO.Path]::GetTempPath()) ('anim-skill-stage-' + [guid]::NewGuid().ToString('N'))
$stage = Join-Path $stageRoot 'chatcut-explainer-anim'
try {
  New-Item -ItemType Directory -Path $stage -Force | Out-Null
  Copy-Item -Path (Join-Path $src '*') -Destination $stage -Recurse -Force
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $skillFile = Join-Path $stage 'SKILL.md'
  $txt = [IO.File]::ReadAllText($skillFile, $utf8NoBom)
  if ($txt -notmatch '\{\{VERSION\}\}') { throw '技能 SKILL.md 缺 {{VERSION}} 占位符，无法写入版本' }
  $txt = $txt.Replace('{{VERSION}}', $Version)
  [IO.File]::WriteAllText($skillFile, $txt, $utf8NoBom)
  # 防呆：发布包不许残留任何模板占位符
  $left = [regex]::Matches($txt, '\{\{[A-Z_]+\}\}')
  if ($left.Count -gt 0) { throw ('SKILL.md 仍有未替换占位符：' + (($left | ForEach-Object { $_.Value } | Select-Object -Unique) -join ',')) }
  $files = @(Get-ChildItem -LiteralPath $stage -Recurse -File | Sort-Object FullName | ForEach-Object { [ordered]@{ path = $_.FullName.Substring($stage.Length + 1).Replace('\', '/'); bytes = $_.Length } })
  if ($files.Count -lt 11) { throw "包成员异常偏少：$($files.Count)" }
  if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }
  $zip = Join-Path $OutDir ("chatcut-explainer-anim-v{0}.zip" -f $Version)
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($stageRoot, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
  $sha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
  [ordered]@{ ok = $true; version = $Version; zip = $zip; bytes = (Get-Item -LiteralPath $zip).Length; sha256 = $sha; files = $files } | ConvertTo-Json -Depth 6
} catch {
  Write-Error $_.Exception.Message
  exit 1
} finally {
  if (Test-Path -LiteralPath $stageRoot) { Remove-Item -LiteralPath $stageRoot -Recurse -Force }
}
