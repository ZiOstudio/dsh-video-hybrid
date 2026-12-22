#!/usr/bin/env node
/**
 * doctor.mjs —— video-hybrid 安装体检（只读）
 * [INPUT]  无参数或 --json；读取 runtime-config.mjs 解析出的路径。
 * [OUTPUT]  人话检查清单（退出码 0=全过，1=有 FAIL）；--json 输出机器可读结果。
 * [POS]     安装器末尾、升级后、故障排查时运行；不会改任何文件或 ChatCut 设置。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { KIT_ROOT, FFMPEG, FFPROBE, ARCHIVE_ROOT, OUTPUT_DIR, SOURCE_ARCHIVE_DIR } from './runtime-config.mjs'
import { createChatCut } from './chatcut-mcp.mjs'
import { inspectChatCut } from './chatcut-compat.mjs'
import { discoverAsr } from './asr/discover.mjs'

const JSON_OUT = process.argv.includes('--json')
const rows = []
const add = (name, ok, detail, fix = '') => rows.push({ name, ok, detail, fix })
const run = (bin, args) => spawnSync(bin, args, { encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024, windowsHide: true })
const file = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }

// 1) 系统与运行时
const nodeMajor = Number(process.versions.node.split('.')[0])
add('Node.js', nodeMajor >= 22, `v${process.versions.node}（需要 22+）`, '安装 Node.js 22 或更新 LTS；安装器检测到缺失时尝试下载便携版')
add('Windows', process.platform === 'win32' && process.arch === 'x64', `${process.platform}/${process.arch}（只支持 Windows 10/11 x64）`, '本版本只支持 Windows x64；ARM64/Mac/Linux 请等后续版本')
const free = (() => { try { const st = fs.statfsSync(KIT_ROOT); return st.bavail * st.bsize / 1024 ** 3 } catch { return null } })()
if (free != null) add('套件磁盘空余', free >= 2, `${free.toFixed(1)} GB（仅套件盘；素材盘另需 ≥10GB）`, '清理出至少 10GB 再装素材/模型')

// 2) ffmpeg / ffprobe
for (const [label, bin] of [['ffmpeg', FFMPEG], ['ffprobe', FFPROBE]]) {
  const r = run(bin, ['-version'])
  if (r.status !== 0) { add(label, false, `不可用：${bin}`, '安装含 ffmpeg+ffprobe 的完整版；或重跑安装器自动下载'); continue }
  const ver = (r.stdout.match(/(?:ffmpeg|ffprobe) version (\S+)/) || [])[1] || '?'
  if (label === 'ffmpeg') {
    const libass = /--enable-libass/.test(r.stdout)
    add('ffmpeg', libass, `v${ver}${libass ? ' · 带 libass' : ' · 缺 libass（本地兜底烧字幕会失败）'}`, libass ? '' : '换 gyan.dev 的 full/essentials 完整构建')
  } else add('ffprobe', true, `v${ver}`)
}

// 3) 本地听写引擎（解耦：任一兼容引擎可用即通过；优先复用已有，不强制千问）
const asrDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'asr')
const asrFiles = ['index.mjs', 'discover.mjs', 'contract.mjs', 'qwen3.mjs', 'whisper-cpp.mjs', 'faster-whisper.mjs', 'faster_whisper_worker.py']
const asrMissing = asrFiles.filter((f) => !file(path.join(asrDir, f)))
add('听写适配器层', asrMissing.length === 0, asrMissing.length ? `缺少 ${asrMissing.join('、')}` : 'tools/video/asr（统一输出+校验，多引擎）', '重跑安装器或从仓库复制 tools/video/asr 目录')
const discovery = discoverAsr({ installRoot: KIT_ROOT })
const selectedEngine = discovery.selected ? discovery.engines.find((e) => e.id === discovery.selected) : null
if (selectedEngine) {
  add('本地听写引擎', true, `${selectedEngine.label} · ${selectedEngine.capability || ''} · ${selectedEngine.detail || selectedEngine.exe || selectedEngine.model || ''}`.trim())
} else {
  const details = discovery.engines.map((e) => `${e.id}: ${e.reason}`).join('；')
  add('本地听写引擎', false, `没有可用引擎（请求=${discovery.requested}）${details}`, '重跑安装器：没有现成引擎时会按电脑配置推荐并准备轻量 whisper.cpp；也可配置已有 whisper.cpp / faster-whisper / 千问；不会消耗 ChatCut 转录')
}
if (selectedEngine?.id === 'qwen3') {
  add('听写设备策略', ['auto', 'gpu', 'cpu'].includes(selectedEngine.device), selectedEngine.device, 'VIDEO_HYBRID_QWEN_DEVICE 只能为 auto / gpu / cpu')
} else if (selectedEngine?.id === 'faster-whisper') {
  add('听写设备策略', ['auto', 'cpu', 'cuda'].includes(selectedEngine.device || 'auto'), selectedEngine.device || 'auto', 'VIDEO_HYBRID_FASTER_WHISPER_DEVICE 只能为 auto / cpu / cuda')
} else {
  add('听写设备策略', Boolean(selectedEngine), selectedEngine ? `${selectedEngine.id} 使用引擎默认设备（VIDEO_HYBRID_ASR_ENGINE 可指定引擎）` : '无可用听写引擎', '先让本地听写引擎可用')
}

// 4) ChatCut 本地 MCP
const mcp = process.env.CHATCUT_MCP_CMD || path.join(process.env.APPDATA || '', 'ChatCut', 'chatcut-mcp.cmd')
add('ChatCut 本地 MCP 启动器', file(mcp), mcp, '安装并启动一次 ChatCut Desktop，登录免费账号；正常后该启动器会自动出现')
if (file(mcp)) {
  let compat = null
  let probeError = ''
  try {
    const cc = await createChatCut({
      clientName: 'video-hybrid-doctor',
      initTimeoutMs: Number(process.env.VIDEO_HYBRID_CHATCUT_TIMEOUT_MS) || 20000,
    })
    try { compat = await inspectChatCut(cc, { launcherPath: mcp, probes: true }) }
    finally { await cc.close() }
  } catch (e) { probeError = String(e.message || e).slice(0, 400) }
  if (compat) {
    add(
      'ChatCut 兼容性（只读）',
      compat.compatible,
      `${compat.verdict} · app ${compat.current.appVersion || '未知'} / MCP ${compat.current.mcpServerVersion || '未知'} · ${compat.current.toolCount} 工具 · ${compat.message}`,
      'ChatCut 更新导致必需工具/返回形状变化：先别剪片；运行 node tools\\video\\chatcut-bridge.mjs doctor 留存输出，等兼容清单更新或回滚 ChatCut'
    )
  } else {
    add('ChatCut 兼容性（只读）', false, `MCP 探测失败：${probeError || '无输出'}`, '确认 ChatCut Desktop 能打开并保持登录；再运行 node tools\\video\\chatcut-bridge.mjs doctor')
  }
}

// 5) 技能安装与归档目录配置
const skill = process.env.VIDEO_HYBRID_SKILL_PATH || path.join(os.homedir(), '.agents', 'skills', 'video-hybrid', 'SKILL.md')
add('video-hybrid 技能已安装', file(skill), skill, '重跑安装器，把技能复制到 %USERPROFILE%\\.agents\\skills\\video-hybrid')
for (const [label, dir] of [['成品归档目录', OUTPUT_DIR], ['原片底档目录', SOURCE_ARCHIVE_DIR]]) {
  const ok = fs.existsSync(dir) || fs.existsSync(path.dirname(dir))
  add(label, ok, dir, '确认归档路径所在磁盘存在，或改 config.json 的 archiveRoot')
}
add('归档根', true, ARCHIVE_ROOT)

const failed = rows.filter((r) => !r.ok)
if (JSON_OUT) console.log(JSON.stringify({ ok: failed.length === 0, kitRoot: KIT_ROOT, checks: rows, failed: failed.length }, null, 2))
else {
  console.log('\nvideo-hybrid 安装体检\n────────────────────────────')
  for (const r of rows) console.log(`${r.ok ? '[OK]  ' : '[FAIL]'} ${r.name.padEnd(18)} ${r.detail}${r.ok ? '' : `\n        → ${r.fix}`}`)
  console.log('────────────────────────────')
  console.log(failed.length ? `有 ${failed.length} 项需要处理，按上面的 → 修复。` : '全部就绪。用你的 Agent（DSH / Codex / Claude Code / WorkBuddy 等）打开剪辑工作区说「剪一下」即可。')
}
process.exitCode = failed.length ? 1 : 0
