#!/usr/bin/env node
/**
 * render-final.mjs —— 按 cuts.json 拼片：切段 + 每个切点叠化 + 烧中文字幕，一次编码成型
 *
 * [INPUT] --input 源视频 / --cuts jianqi 产出的 cuts.json / --asr jianqi 产出的 asr.json（Qwen 字级时间戳适配后的兼容结构）
 *         --fps 输出帧率，默认 auto = 跟随源片（标准帧率就近吸附，上限 60）
 *         输出分辨率默认跟随源片，不缩放；只有传 --scale <高> 才缩放（hybrid draft 用它压 720p，full 不传）
 * [OUTPUT] <out> 下的成片 mp4、subs.ass、filter.txt、render-stats.json
 * [POS] tools/video 下的独立 CLI；jianqi.mjs 的后半段（jianqi 只负责算保留区间）
 *        同时导出 buildCues，供 jianqi.mjs 首次生成 subs-draft.srt 初稿复用同一套断句逻辑
 * [PROTOCOL] 变更时更新此头部，然后检查 AGENTS.md
 */
import { FFMPEG, FFPROBE } from './runtime-config.mjs'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'


function parseArgs(argv) {
  const a = { transition: 0.3, fontSize: 54, maxChars: 14, maxCue: 4.0, gapBreak: 0.7, marginV: 60, bold: 0, outline: 3, shadow: 1 }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = argv[i + 1]
    if (k === '--input') { a.input = v; i++ }
    else if (k === '--cuts') { a.cuts = v; i++ }
    else if (k === '--asr') { a.asr = v; i++ }
    else if (k === '--segments') { a.segments = v; i++ }
    else if (k === '--srt') { a.srt = v; i++ }
    else if (k === '--out') { a.out = v; i++ }
    else if (k === '--transition') { a.transition = Number(v); i++ }
    else if (k === '--font-size') { a.fontSize = Number(v); i++ }
    else if (k === '--max-chars') { a.maxChars = Number(v); i++ }
    else if (k === '--margin-v') { a.marginV = Number(v); i++ }
    else if (k === '--bold') a.bold = 1
    else if (k === '--outline') { a.outline = Number(v); i++ }
    else if (k === '--shadow') { a.shadow = Number(v); i++ }
    else if (k === '--expand') a.expand = true
    else if (k === '--scale') { a.scale = Number(v); i++ }
    else if (k === '--no-subs') a.noSubs = true
    else if (k === '--head') { a.head = Number(v); i++ }
    else if (k === '--no-trans') a.noTrans = true
    else if (k === '--fps') { a.fps = v; i++ }
  }
  if (!a.input || !a.out) throw new Error('缺 --input 或 --out')
  if (!a.segments) for (const k of ['cuts', 'asr']) if (!a[k]) throw new Error(`缺 --${k}（或改用 --segments + --srt）`)
  return a
}

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, ...opts })
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} 失败 (${r.status})\n${(r.stderr || '').slice(-2500)}`)
  return r
}

const probe = (file) => {
  const r = run(FFPROBE,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])
  const j = JSON.parse(r.stdout)
  const v = (j.streams || []).find((s) => s.codec_type === 'video')
  const raw = v?.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v?.r_frame_rate
  return { duration: Number(j.format?.duration ?? 0), width: v?.width, height: v?.height, fps: parseFps(raw) }
}

/** "60000/1001" -> 59.94；解析失败返回 0 */
function parseFps(raw) {
  if (!raw || typeof raw !== 'string') return 0
  if (raw.includes('/')) {
    const [a, b] = raw.split('/').map(Number)
    return b ? a / b : 0
  }
  const n = Number(raw)
  return Number.isFinite(n) ? n : 0
}

// 常见帧率吸附，避免把 59.94 写成 60.0 造成轻微音画漂移
const STD_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]

/** 跟随源帧率；非标准值就近取整，上限 60（超过 60 只是徒增体积） */
function normalizeFps(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 30
  // 取距离最近的候选，不能取「第一个落在阈值内」的——否则 60 会被吸附成 59.94
  let best = 0
  let bestD = Infinity
  for (const s of STD_FPS) {
    const d = Math.abs(s - n)
    if (d < bestD) { bestD = d; best = s }
  }
  if (bestD < 0.6) return best
  return Math.min(60, Math.max(10, Math.round(n)))
}

const assTime = (t) => {
  const cs = Math.max(0, Math.round(t * 100))
  const h = Math.floor(cs / 360000)
  const m = Math.floor((cs % 360000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  const c = cs % 100
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`
}

export function buildCues(ranges, asr, opt, T) {
  // 每个词在新时间线上的位置
  const words = []
  for (const seg of asr.segments || []) {
    for (const w of seg.words || []) {
      const text = String(w.word ?? '').replace(/[。，,、！？!?；;：:\s]/g, '')
      if (text) words.push({ text, start: w.start, end: w.end })
    }
  }
  words.sort((a, b) => a.start - b.start)

  const cues = []
  let idx = 0
  let offset = 0
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i]
    const inRange = []
    while (idx < words.length && words[idx].end <= r.start + 0.001) idx++
    let k = idx
    while (k < words.length && words[k].start < r.end - 0.001) {
      const w = words[k]
      if (w.end <= r.end + 0.08) inRange.push(w)
      k++
    }
    idx = k

    let cue = null
    const flush = () => {
      if (cue && cue.text) cues.push({
        start: Math.max(0, cue.start - 0.02),
        end: cue.wordEnd + 0.14,
        text: cue.text,
      })
      cue = null
    }
    for (const w of inRange) {
      const ns = offset + (w.start - r.start)
      const ne = offset + (w.end - r.start)
      if (cue && (ns - cue.wordEnd > opt.gapBreak || ne - cue.start > opt.maxCue
        || cue.text.length + w.text.length > opt.maxChars)) flush()
      if (!cue) cue = { start: ns, wordEnd: ne, text: w.text }
      else { cue.text += w.text; cue.wordEnd = ne }
    }
    flush()
    offset += (r.end - r.start) - (i < ranges.length - 1 ? T : 0)
  }
  return cues
}

function parseSrt(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/\r/g, '')
  const cues = []
  for (const block of raw.split(/\n\n+/)) {
    const lines = block.split('\n').filter(Boolean)
    const ti = lines.findIndex((l) => l.includes('-->'))
    if (ti < 0) continue
    const [a, b] = lines[ti].split('-->').map((s) => s.trim())
    const toSec = (s) => {
      const m = s.match(/(\d+):(\d+):(\d+)[,.](\d+)/)
      return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : NaN
    }
    const text = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').trim()
    if (text) cues.push({ start: toSec(a), end: toSec(b), text })
  }
  return cues
}

function writeAss(cues, file, opt) {
  const head = [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1920', 'PlayResY: 1080', 'WrapStyle: 2', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Microsoft YaHei,${opt.fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,${opt.bold},0,0,0,100,100,0,0,1,${opt.outline},${opt.shadow},2,60,60,${opt.marginV},1`,
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  const body = cues.map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${c.text.replace(/[{}]/g, '')}`)
  fs.writeFileSync(file, head.concat(body).join('\n') + '\n', 'utf8')
}

function buildFilter(ranges, opt, T, hasSubs, fps) {
  const n = ranges.length
  const L = []
  L.push(`[0:v]split=${n}${ranges.map((_, i) => `[vs${i}]`).join('')}`)
  ranges.forEach((r, i) => {
    L.push(`[vs${i}]trim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},setpts=PTS-STARTPTS,fps=${fps},format=yuv420p,settb=AVTB[v${i}]`)
  })
  let cur = 'v0'
  let len = ranges[0].end - ranges[0].start
  for (let i = 1; i < n; i++) {
    const d = ranges[i].end - ranges[i].start
    const dur = opt.noTrans ? 0 : T
    const out = i === n - 1 ? 'vlast' : `vx${i}`
    L.push(`[${cur}][v${i}]xfade=transition=fade:duration=${dur.toFixed(3)}:offset=${(len - dur).toFixed(3)}[${out}]`)
    cur = out
    len = len + d - dur
  }
  if (n === 1) L.push('[v0]null[vlast]')

  L.push(`[0:a]asplit=${n}${ranges.map((_, i) => `[as${i}]`).join('')}`)
  ranges.forEach((r, i) => {
    L.push(`[as${i}]atrim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0[a${i}]`)
  })
  cur = 'a0'
  for (let i = 1; i < n; i++) {
    const dur = opt.noTrans ? 0 : T
    const out = i === n - 1 ? 'alast' : `ax${i}`
    if (dur > 0) L.push(`[${cur}][a${i}]acrossfade=d=${dur.toFixed(3)}:c1=tri:c2=tri[${out}]`)
    else L.push(`[${cur}][a${i}]concat=n=2:v=0:a=1[${out}]`)
    cur = out
  }
  if (n === 1) L.push('[a0]anull[alast]')

  const post = []
  if (hasSubs) post.push('ass=subs.ass')
  if (opt.scale) post.push(`scale=-2:${opt.scale}:flags=lanczos`)
  L.push(`[vlast]${post.length ? post.join(',') : 'null'}[vout]`)
  L.push('[alast]anull[aout]')
  return L.join(';\n')
}

function main() {
  const opt = parseArgs(process.argv.slice(2))
  const T = opt.noTrans ? 0 : opt.transition
  let ranges, sourceDuration
  if (opt.segments) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(opt.segments), 'utf8'))
    const segs = Array.isArray(raw) ? raw : raw.segments
    ranges = segs.map((s) => ({ start: Number(s.start), end: Number(s.end) }))
    sourceDuration = Number((Array.isArray(raw) ? 0 : raw.sourceDuration) ?? 0)
  } else {
    const cuts = JSON.parse(fs.readFileSync(path.resolve(opt.cuts), 'utf8'))
    ranges = cuts.ranges
    sourceDuration = cuts.originalDuration
  }
  let planned = ranges.reduce((s, r) => s + (r.end - r.start), 0)
  // 开头优先：只渲前 N 秒，先把开头的视觉/节奏定下来再延展全片
  if (opt.head > 0 && planned > opt.head) {
    let acc = 0
    const cut = []
    for (const r of ranges) {
      const len = r.end - r.start
      if (acc + len <= opt.head + 1e-6) { cut.push(r); acc += len; continue }
      const keep = opt.head - acc
      if (keep > 0.2) cut.push({ start: r.start, end: Number((r.start + keep).toFixed(3)) })
      break
    }
    ranges = cut
    planned = ranges.reduce((s, r) => s + (r.end - r.start), 0)
    console.log(`[head] 只渲前 ${opt.head}s（${ranges.length} 段，实际 ${planned.toFixed(2)}s）`)
  }
  // 居中叠化：每段向两侧各借 T/2，叠化吃掉 T，总长与原始段长一致（匹配 ChatCut 的等效做法）
  if (opt.expand && T > 0 && ranges.length > 1) {
    ranges = ranges.map((r, i) => ({
      start: Math.max(0, r.start - (i > 0 ? T / 2 : 0)),
      end: r.end + (i < ranges.length - 1 ? T / 2 : 0),
    }))
  }
  const outFile = path.resolve(opt.out)
  const outDir = path.dirname(outFile)
  fs.mkdirSync(outDir, { recursive: true })

  // 帧率：默认跟随源片（OBS 常见 60fps，以前硬编码 30 会被降帧）
  const srcInfo = probe(path.resolve(opt.input))
  const forced = Boolean(opt.fps) && opt.fps !== 'auto'
  const fps = forced ? normalizeFps(opt.fps) : normalizeFps(srcInfo.fps)
  if (forced && srcInfo.fps && Math.abs(srcInfo.fps - fps) > 0.6) {
    console.warn(`输出帧率按 --fps 指定为 ${fps}（源 ${srcInfo.fps.toFixed(2)}）`)
  } else if (!forced && srcInfo.fps && Math.abs(srcInfo.fps - fps) > 0.6) {
    console.warn(`源帧率 ${srcInfo.fps.toFixed(2)} → 输出 ${fps}（非标准帧率已就近吸附）`)
  }

  let cues = []
  if (!opt.noSubs) {
    cues = opt.srt
      ? parseSrt(path.resolve(opt.srt)).filter((c) => c.start < planned)
        .map((c) => ({ ...c, end: Math.min(c.end, planned) }))
      : buildCues(ranges, JSON.parse(fs.readFileSync(path.resolve(opt.asr), 'utf8')), opt, T)
    writeAss(cues, path.join(outDir, 'subs.ass'), opt)
  }

  const filter = buildFilter(ranges, opt, T, !opt.noSubs, fps)
  const filterFile = path.join(outDir, 'filter.txt')
  fs.writeFileSync(filterFile, filter, 'utf8')

  const t0 = Date.now()
  run(FFMPEG, [
    '-y', '-i', path.resolve(opt.input),
    '-/filter_complex', 'filter.txt',
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-movflags', '+faststart',
    path.basename(outFile),
  ], { cwd: outDir })

  const info = probe(outFile)
  const stats = {
    input: path.resolve(opt.input), output: outFile,
    sourceDuration, plannedDuration: planned,
    actualDuration: info.duration, segments: ranges.length, cuts: Math.max(0, ranges.length - 1),
    transition: T, expand: Boolean(opt.expand), cues: cues.length, fontSize: opt.fontSize,
    fps, sourceFps: Number((srcInfo.fps || 0).toFixed(3)),
    width: info.width, height: info.height, bytes: fs.statSync(outFile).size,
    renderSeconds: Number(((Date.now() - t0) / 1000).toFixed(1)),
  }
  fs.writeFileSync(path.join(outDir, 'render-stats.json'), JSON.stringify(stats, null, 2), 'utf8')
  console.log(JSON.stringify(stats, null, 2))
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) {
  try { main() } catch (e) { console.error('ERROR', e.message); process.exit(1) }
}
