# download-utils.ps1 —— 安装器下载/校验辅助（可独立回归）
# [INPUT] 由 install.ps1 点源；依赖调用方提供 Say/Fail。纯函数：Ensure-Dir / Test-ZipUsable / Download-To / Get-OrDownload-Zip / Expand-Zip
# [OUTPUT] 原子落盘下载（.part → dest）、断点续传、损坏 zip 清理重下、解压
# [POS]    下载大文件（Node/ffmpeg/Qwen 约 2.3GB）的可靠性层；不联网也能离线测 Test-ZipUsable
# [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md

function Ensure-Dir([string]$p) {
  if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Force -Path $p | Out-Null }
}

function Test-ZipUsable([string]$zip) {
  if (-not (Test-Path -LiteralPath $zip -PathType Leaf)) { return $false }
  try { if ((Get-Item -LiteralPath $zip).Length -lt 22) { return $false } } catch { return $false }
  try {
    # .NET 读中央目录：能打开且至少有 1 个条目才算完整；比 tar -tf 可靠（bsdtar 对截断包也可能返回 0）
    Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
    $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
    try { return ($archive.Entries.Count -gt 0) }
    finally { $archive.Dispose() }
  } catch {
    return $false
  }
}

# 只用 Windows 自带 curl.exe（Win10 1803+）下载到 .part：支持断点续传和 curl 层重试；失败保留 .part 供下次续传。
# 没有 curl 时退回 Invoke-WebRequest（写 .part，失败清掉）。只有完整文件才改名为正式文件，绝不会让半个 zip 冒充完整缓存。
function Download-To([string]$url, [string]$dest) {
  Ensure-Dir (Split-Path -Parent $dest)
  $part = "$dest.part"
  Say "下载：$url"
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source --fail --location --silent --show-error --retry 3 --retry-delay 5 --connect-timeout 30 --continue-at - --output $part $url
    $rc = $LASTEXITCODE
    if ($rc -ne 0) {
      $hint = if (Test-Path -LiteralPath $part) { "已保留未完成分片：$part；重跑安装器会续传。若反复失败可删掉 .part 后重试。" } else { '' }
      Fail "下载失败（curl exit=$rc）：$url`n$hint`n检查网络/代理后重试。"
    }
  } else {
    try { Invoke-WebRequest -Uri $url -OutFile $part -UseBasicParsing -TimeoutSec 1800 } catch {
      Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
      Fail "下载失败：$url`n$($_.Exception.Message)`n检查网络/代理后重试。"
    }
  }
  if (-not (Test-Path -LiteralPath $part) -or (Get-Item -LiteralPath $part).Length -lt 1) {
    Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
    Fail "下载结果为空：$url"
  }
  Move-Item -LiteralPath $part -Destination $dest -Force
}

# 已有缓存 zip 先验完整性（tar -tf 能列目录）；截断/损坏就删掉重下；下载后再次校验。
function Get-OrDownload-Zip([string]$url, [string]$zip) {
  if (Test-Path -LiteralPath $zip) {
    if (Test-ZipUsable $zip) { return }
    Say "发现损坏或不完整的缓存包，删除重下：$zip"
    Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
  }
  Download-To $url $zip
  if (-not (Test-ZipUsable $zip)) {
    Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
    Fail "下载的压缩包校验失败（可能网络/代理返回了坏文件）：$zip"
  }
}

function Expand-Zip([string]$zip, [string]$dest) {
  if (-not (Test-ZipUsable $zip)) { Fail "压缩包损坏或不完整：$zip" }
  Ensure-Dir $dest
  $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
  if ($tar) { & $tar.Source -xf $zip -C $dest; if ($LASTEXITCODE -ne 0) { Fail "解压失败：$zip" } }
  else { Expand-Archive -LiteralPath $zip -DestinationPath $dest -Force }
}
