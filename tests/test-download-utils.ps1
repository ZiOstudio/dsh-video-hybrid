param()
# test-download-utils.ps1 —— 离线验证下载工具的 zip 完整性与损坏缓存重下逻辑（不联网）
$ErrorActionPreference = 'Stop'
$script:logs = @()
function Say([string]$m) { $script:logs += $m; Write-Output $m }
function Fail([string]$m) { throw $m }
. (Join-Path $PSScriptRoot '..\scripts\download-utils.ps1')

$tmp = Join-Path $env:TEMP ('vh-download-test-' + [guid]::NewGuid().ToString('N'))
Ensure-Dir $tmp
try {
  $sample = Join-Path $tmp 'hello.txt'
  [IO.File]::WriteAllText($sample, 'hello video-hybrid', (New-Object System.Text.UTF8Encoding($false)))
  $valid = Join-Path $tmp 'valid.zip'
  Compress-Archive -LiteralPath $sample -DestinationPath $valid -Force
  $bad = Join-Path $tmp 'bad.zip'
  [IO.File]::WriteAllBytes($bad, [byte[]](1..40))
  $truncated = Join-Path $tmp 'truncated.zip'
  $bytes = [IO.File]::ReadAllBytes($valid)
  [IO.File]::WriteAllBytes($truncated, $bytes[0..([Math]::Floor($bytes.Length / 2))])

  if (-not (Test-ZipUsable $valid)) { throw 'valid.zip should be usable' }
  if (Test-ZipUsable $bad) { throw 'bad.zip should be rejected' }
  if (Test-ZipUsable $truncated) { throw 'truncated.zip should be rejected' }
  if (Test-ZipUsable (Join-Path $tmp 'missing.zip')) { throw 'missing zip should be rejected' }

  # 覆盖真实下载函数：只是复制本地有效 zip，验证缓存命中 / 损坏重下 / 缺失下载三条路径
  $script:downloadCount = 0
  function Download-To([string]$url, [string]$dest) { $script:downloadCount++; Copy-Item -LiteralPath $valid -Destination $dest -Force }

  $cache = Join-Path $tmp 'cache.zip'
  Copy-Item -LiteralPath $valid -Destination $cache
  Get-OrDownload-Zip 'https://example.invalid/cache.zip' $cache
  if ($script:downloadCount -ne 0) { throw 'valid cache should not download' }

  [IO.File]::WriteAllBytes($cache, [byte[]](1..40))
  Get-OrDownload-Zip 'https://example.invalid/cache.zip' $cache
  if ($script:downloadCount -ne 1) { throw 'corrupt cache should trigger one download' }
  if (-not (Test-ZipUsable $cache)) { throw 'cache should be repaired' }

  $missing = Join-Path $tmp 'new.zip'
  Get-OrDownload-Zip 'https://example.invalid/new.zip' $missing
  if ($script:downloadCount -ne 2) { throw 'missing zip should download once' }
  if (-not (Test-ZipUsable $missing)) { throw 'new zip should be valid' }

  Write-Output 'test-download-utils PASS: zip integrity, valid cache hit, corrupt cache redownload, missing download'
} finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
