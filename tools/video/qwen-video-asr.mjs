#!/usr/bin/env node
/**
 * qwen-video-asr.mjs —— Qwen3-ASR-1.7B + ForcedAligner 的视频字幕听写适配器（纯 Node，无 Python 依赖）
 *
 * [INPUT]  --input 16k 单声道 wav；--out-dir 工作目录；[--out-json 输出路径]；[--language Chinese]；[--device auto|cpu|gpu]
 * [OUTPUT] <out-dir>/asr/asr-input.qwen.json（whisper 兼容 segments[].words[]）、qwen-chars.json、qwen.txt、qwen.srt
 * [POS]    jianqi.mjs 调用的本地听写适配器；推理用 Qwen3-ASR-Transcribe/transcribe.exe。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 *
 * auto 模式（跨厂商，不依赖 CUDA）：默认 DirectML+Vulkan → 失败改仅 Vulkan 解码(--no-dml) + CPU 编码 → 再失败改全 CPU(--no-dml --no-vulkan)。
 * 预编译 exe 在中文 Windows 控制台 stdout 默认 GBK，这里沿用隐藏 UTF-8 控制台（chcp 65001）避免 emoji 输出异常中断。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { QWEN_EXE, QWEN_MODEL_DIR, QWEN_DEVICE } from './runtime-config.mjs'

const isDirect = Boolean(process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)))
const args = { language: 'Chinese', device: QWEN_DEVICE || 'auto' }
if (isDirect) {
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--input') args.input = argv[++i]
    else if (k === '--out-dir') args.outDir = argv[++i]
    else if (k === '--out-json') args.outJson = argv[++i]
    else if (k === '--language') args.language = argv[++i]
    else if (k === '--device') args.device = String(argv[++i] || 'auto').toLowerCase()
    else if (k === '--help' || k === '-h') { console.log('用法: node qwen-video-asr.mjs --input <16k.wav> --out-dir <工作目录> [--out-json <json>] [--language Chinese] [--device auto|cpu|gpu]'); process.exit(0) }
    else throw new Error('未知参数: ' + k)
  }
}
if (isDirect && (!args.input || !args.outDir)) { console.error('缺 --input / --out-dir'); process.exit(2) }
const wav = isDirect ? path.resolve(args.input) : ''
const outDir = isDirect ? path.resolve(args.outDir) : ''
const asrDir = outDir ? path.join(outDir, 'asr') : ''
if (isDirect) fs.mkdirSync(asrDir, { recursive: true })

function baseNoExt(p) { const e = path.extname(p); return e ? p.slice(0, -e.length) : p }
const stem = path.basename(baseNoExt(wav))
const rawJson = baseNoExt(wav) + '.json'
function cleanOutputs() {
  for (const suf of ['.txt', '.srt', '.json']) { try { fs.unlinkSync(baseNoExt(wav) + suf) } catch {} }
}

function psQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'" }
function runExe(profile, language = args.language, timeout = 1800000) {
  // both = DirectML 编码器 + Vulkan 解码器；vulkan = 仅 Vulkan 解码器（编码器回落 CPU）；cpu = 全 CPU
  const extra = profile === 'cpu' ? ' --no-dml --no-vulkan' : profile === 'vulkan' ? ' --no-dml' : ''
  const ps = [
    "$ErrorActionPreference = 'Stop'",
    `$exe = ${psQuote(QWEN_EXE)}`,
    `$model = ${psQuote(QWEN_MODEL_DIR)}`,
    `$wav = ${psQuote(wav)}`,
    `$wd = ${psQuote(outDir)}`,
    "$cmdArgs = '/c chcp 65001>nul & \"' + $exe + '\" \"' + $wav + '\" -m \"' + $model + '\" -l ' + " + psQuote(language) + " + ' --temperature 0.0 --quiet -y" + extra + "'",
    "$p = Start-Process -FilePath cmd.exe -ArgumentList $cmdArgs -WorkingDirectory $wd -WindowStyle Hidden -PassThru -Wait",
    "exit $p.ExitCode",
  ].join('\n')
  const ps1 = path.join(os.tmpdir(), `video-hybrid-qwen-${process.pid}-${Date.now()}.ps1`)
  fs.writeFileSync(ps1, '\uFEFF' + ps + '\n', 'utf8')
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true })
    if (r.stdout?.trim()) process.stderr.write(r.stdout.trim() + '\n')
    if (r.error) throw r.error
    return Number(r.status)
  } finally { try { fs.unlinkSync(ps1) } catch {} }
}

const PUNCT = /^[，。？！、；：,.?!;:…]+$/
const END_PUNCT = /[。！？!?；;…]$/
const CJK_CHAR = /^[\u4e00-\u9fff]$/
const TRAIL_PUNCT = /([，。？！、；：,.?!;:…]+)$/
const FILLERS = new Set([...'嗯呃额啊哦唉唔诶哎呀嘛'])

/** Qwen ForcedAligner 的逐字结果 → jianqi/render-final 用的 whisper 风格 segments/words（与旧 Python 适配器逐行等价）。 */
export function charsToWhisper(items) {
  const toks = []
  let asciiOpen = null
  const flushAscii = () => { if (asciiOpen) { toks.push(asciiOpen); asciiOpen = null } }
  for (const it of items || []) {
    const raw = String(it.text ?? '')
    if (!raw) continue
    if (/^\s+$/u.test(raw)) { flushAscii(); continue }
    const s = Number(it.start ?? 0)
    const e = Number(it.end ?? it.start ?? 0)
    if (/^[A-Za-z0-9'\-]$/.test(raw)) {
      if (!asciiOpen) asciiOpen = { word: raw, start: s, end: e, probability: 1.0 }
      else { asciiOpen.word += raw; asciiOpen.end = Math.max(asciiOpen.end, e) }
      continue
    }
    flushAscii()
    if (PUNCT.test(raw)) {
      if (toks.length) { toks[toks.length - 1].word += raw; toks[toks.length - 1].end = Math.max(toks[toks.length - 1].end, e) }
      continue
    }
    toks.push({ word: raw, start: s, end: Math.max(s, e), probability: 1.0 })
  }
  flushAscii()

  // 单字中文按 3 字一组收成词块；语气词单字单独成块，保留去口癖能力，标点挂块尾
  const grouped = []
  let hanBuf = []
  const flushHan = () => {
    if (!hanBuf.length) return
    grouped.push({ word: hanBuf.map((x) => x.word).join(''), start: hanBuf[0].start, end: Math.max(...hanBuf.map((x) => x.end)), probability: 1.0 })
    hanBuf = []
  }
  for (const tk of toks) {
    const m = TRAIL_PUNCT.exec(tk.word)
    const punct = m ? m[1] : ''
    const core = punct ? tk.word.slice(0, -punct.length) : tk.word
    if (CJK_CHAR.test(core) && !FILLERS.has(core)) {
      hanBuf.push({ word: core, start: tk.start, end: tk.end })
      if (punct) { flushHan(); grouped[grouped.length - 1].word += punct }
      else if (hanBuf.length >= 3) flushHan()
      continue
    }
    flushHan()
    grouped.push(tk)
  }
  flushHan()

  const segs = []
  let cur = []
  for (let i = 0; i < grouped.length; i++) {
    const w = grouped[i]
    cur.push(w)
    const nxt = grouped[i + 1] || null
    const gap = nxt ? nxt.start - w.end : 0
    const longEnough = cur.length >= 1 && [...cur.map((x) => x.word).join('')].length >= 40
    if (END_PUNCT.test(w.word) || gap >= 0.85 || longEnough || !nxt) {
      segs.push({ id: segs.length, start: cur[0].start, end: Math.max(...cur.map((x) => x.end)), text: cur.map((x) => x.word).join(''), words: cur })
      cur = []
    }
  }
  return { text: grouped.map((w) => w.word).join(''), language: 'zh', engine: 'qwen3-asr-1.7b', segments: segs }
}

export function main() {
  if (!fs.existsSync(QWEN_EXE)) { console.error(`Qwen transcribe.exe 不存在: ${QWEN_EXE}（运行 doctor.mjs 或缺模型/运行时）`); return 2 }
  const t0 = Date.now()
  let device = args.device === 'gpu' ? 'gpu' : args.device === 'cpu' ? 'cpu' : 'auto'
  let used = 'gpu'
  cleanOutputs()
  // 跨厂商策略：NVIDIA/AMD/Intel 都走通用 DirectML/Vulkan，不依赖 CUDA。
  // auto: 双加速 → 仅 Vulkan 解码（DirectML 驱动异常时仍可借显卡）→ 全 CPU；gpu: 只试两种显卡档；cpu: 只走 CPU。
  const profiles = device === 'cpu' ? ['cpu'] : device === 'gpu' ? ['both', 'vulkan'] : ['both', 'vulkan', 'cpu']
  const labels = { both: 'gpu', vulkan: 'gpu-vulkan-only', cpu: 'cpu' }
  let rc = 1
  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i]
    if (i > 0) {
      const hint = profile === 'cpu' ? '全 CPU 模式（--no-dml --no-vulkan）' : '仅 Vulkan 解码器 + CPU 编码（--no-dml）'
      console.error(`[qwen-asr] 上一档显卡模式失败，自动改用 ${hint} 重试…`)
      cleanOutputs()
    }
    used = labels[profile]
    rc = runExe(profile, args.language)
    if (rc === 0 && fs.existsSync(rawJson)) break
  }
  if (rc !== 0 || !fs.existsSync(rawJson)) { console.error(`Qwen ASR 运行失败 exit=${rc} raw_json=${fs.existsSync(rawJson)}`); return 1 }
  const items = JSON.parse(fs.readFileSync(rawJson, 'utf8'))
  const whisper = { ...charsToWhisper(items), deviceUsed: used }
  const outJson = args.outJson ? path.resolve(args.outJson) : path.join(asrDir, `${stem}.qwen.json`)
  fs.mkdirSync(path.dirname(outJson), { recursive: true })
  fs.writeFileSync(outJson, JSON.stringify(whisper, null, 2), 'utf8')
  for (const [suf, target] of [['.txt', 'qwen.txt'], ['.srt', 'qwen.srt'], ['.json', 'qwen-chars.json']]) {
    const src = baseNoExt(wav) + suf
    if (!fs.existsSync(src)) continue
    const dst = path.join(asrDir, target)
    try { fs.renameSync(src, dst) } catch { fs.copyFileSync(src, dst); try { fs.unlinkSync(src) } catch {} }
  }
  console.error(`[qwen-asr] ${path.basename(wav)} → ${path.basename(outJson)}，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s，${whisper.segments.length} 段 / ${items.length} 字级时间戳（${used}）`)
  return 0
}

if (isDirect) {
  try { process.exitCode = main() } catch (e) { console.error(e?.stack || e.message); process.exitCode = 1 }
}
