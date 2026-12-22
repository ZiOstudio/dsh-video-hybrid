#!/usr/bin/env node
/**
 * jianqi.mjs —— 口播「剪气口」流水线
 *
 * [INPUT] 一段带口播的视频（mp4/mov/mkv）；本地听写引擎由 asr/index.mjs 自动选（已有千问/whisper.cpp/faster-whisper 任一可用；--engine 可指定）与 ffmpeg
 * [OUTPUT] <out>/<name>-clean.mp4（去掉嗯啊/口误/长停顿的一版，--dry 则不渲）、asr.json（统一契约：provider/capabilities/segments[].words[]）、cuts.json、subs-draft.srt（初稿，按 cuts 时间线首次生成；已存在则保留你改过的版本，除非 --reset-subs）；<out>/asr/ 留引擎原始输出
 * [POS] tools/video 下的独立 CLI；被 agent 调用，不依赖 DSH 插件
 * [PROTOCOL] 变更时更新此头部，然后检查 AGENTS.md
 *
 * 引擎解耦：默认按 qwen3 → whisper-cpp → faster-whisper 选本机第一个可用（见 asr/discover.mjs）。
 *           --engine auto|qwen3|whisper-cpp|faster-whisper；旧 --asr/--model 参数传入时忽略并提示。
 *           缺本地引擎直接报错，绝不触发 ChatCut 免费转录；切点/字幕/交付只认统一 asr.json 结构。
 *
 * 为什么不塞进 video_build：气口是逐词时间码决定的，几十上百段，交给一个
 * filter_complex 一次重编码最稳；video_build 负责之后的字幕/转场/调色。
 */
import { FFMPEG, FFPROBE } from './runtime-config.mjs'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PAUSE, pauseClass, refineRanges, loadEnvelope } from './audio-edit.mjs'
import { buildCues } from './render-final.mjs'
import { transcribeAudio } from './asr/index.mjs'
const HERE = path.dirname(fileURLToPath(import.meta.url))


// 纯语气词：出现就删
const FILLERS = new Set(['嗯', '呃', '额', '啊', '哦', '唉', '唔', '诶', '哎', '呀', '嘛', '嗯嗯', '呃呃', '啊啊'])
// ASR 常把语气词听成这些字；只在「前后都有停顿、本身很短」时才删，避免误伤真词
const FILLER_VARIANTS = new Set(['稳', '饿', '阿', '恩', '噢', '喔', '嘞', '咯', '嘿', '哈', '咳', '呣', '唷'])

function parseArgs(argv) {
  const a = { pad: 0.10, maxPause: 0.45, breath: 0.25, dry: false, energy: true }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--input') a.input = argv[++i]
    else if (k === '--out') a.out = argv[++i]
    else if (k === '--engine') a.engine = argv[++i]
    else if (k === '--model' || k === '--asr') {
      argv[++i]
      console.warn(`⚠ ${k} 是旧参数；现在用 --engine auto|qwen3|whisper-cpp|faster-whisper，已忽略`)
    }
    else if (k === '--pad') a.pad = Number(argv[++i])
    else if (k === '--max-pause') a.maxPause = Number(argv[++i])
    else if (k === '--breath') a.breath = Number(argv[++i])
    else if (k === '--dry') a.dry = true
    else if (k === '--no-energy') a.energy = false
    else if (k === '--force') a.force = true
    else if (k === '--reset-subs') a.resetSubs = true
  }
  if (!a.input) throw new Error('缺 --input')
  return a
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts })
  if (r.status !== 0) {
    throw new Error(`${path.basename(cmd)} 失败 (${r.status})\n${(r.stderr || '').slice(-2000)}`)
  }
  return r
}

function probe(file) {
  const r = run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])
  const j = JSON.parse(r.stdout)
  const v = (j.streams || []).find((s) => s.codec_type === 'video')
  const au = (j.streams || []).find((s) => s.codec_type === 'audio')
  return {
    duration: Number(j.format?.duration ?? 0),
    width: v?.width, height: v?.height,
    fps: v?.r_frame_rate, hasAudio: Boolean(au), hasVideo: Boolean(v),
  }
}

function transcribe(input, outDir, engine = 'auto') {
  fs.mkdirSync(outDir, { recursive: true })
  const wav = path.join(outDir, 'asr-input.wav')
  run(FFMPEG, ['-y', '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav])
  // 引擎由 asr/index.mjs 统一选择/适配/校验；无可用引擎直接抛错，不动用 ChatCut 转录
  const r = transcribeAudio({ wav, outDir, engine: engine || 'auto' })
  return { asr: r.result, engineInfo: r.engineInfo }
}

/** 把 whisper 的 words 整理成 [{text,start,end,p}]，跨段拼接 */
function flattenWords(asr) {
  const words = []
  const segs = asr.segments || []
  for (let si = 0; si < segs.length; si++) {
    const ws = segs[si].words || []
    for (let wi = 0; wi < ws.length; wi++) {
      const w = ws[wi]
      const raw = String(w.word ?? '').replace(/\s/g, '')
      const text = clean(raw)
      if (!text) continue
      // raw 保留标点：停顿预算要看句尾是逗号还是句号；text 去标点：判语气词要用干净文本
      words.push({
        text, raw, start: w.start, end: w.end,
        p: w.probability ?? 1, segLast: wi === ws.length - 1,
      })
    }
  }
  return words
}

const clean = (s) => s.replace(/[。，,、！？!?；;：:.…\-—"'“”]/g, '')

/**
 * 计算保留区间。
 * 返回 { ranges, removed, stats }
 */
export function computeRanges(words, {
  duration, pad = 0.10, maxPause = 0.45, breath = 0.25, pause = PAUSE,
} = {}) {
  const removed = []
  const kept = []
  const byStart = [...words].sort((a, b) => a.start - b.start)
  let dropped = 0 // 上一个保留词之后删掉了几个词——决定这里该给「拼接」还是「正常停顿」

  for (let i = 0; i < byStart.length; i++) {
    const w = byStart[i]
    const t = clean(w.text)
    const dur = w.end - w.start
    const prev = byStart[i - 1]
    const next = byStart[i + 1]
    const prevGap = prev ? w.start - prev.end : 0
    const nextGap = next ? next.start - w.end : 0

    if (FILLERS.has(t)) {
      removed.push({ ...w, reason: '语气词' })
      dropped++
      continue
    }
    // 重复结巴：同一个词连着来两次，留一个
    if (next && clean(next.text) === t && w.end - w.start < 0.55 && next.end - next.start < 0.55) {
      removed.push({ ...w, reason: '重复' })
      dropped++
      continue
    }
    // 疑似语气词：单字、很短、前后都有停顿时才删（ASR 常把「嗯」写成「稳/饿/阿」）
    if (t.length === 1 && dur <= 0.55 && prevGap >= 0.15 && nextGap >= 0.15
      && (FILLER_VARIANTS.has(t) || w.p < 0.72)) {
      removed.push({ ...w, reason: `疑似语气词(${t})` })
      dropped++
      continue
    }
    kept.push(dropped ? { ...w, droppedBefore: dropped } : w)
    dropped = 0
  }

  // 生成保留区间：停顿按「前一个词尾的标点」给预算
  //   逗号 0.40 / 句号 0.55 / 换段 0.70 / 删口癖后的拼接 0.04
  //   没有标点的素材（模型不出标点）退回老规矩：≤maxPause 原样留，长了切到 breath
  const ranges = []
  const pauseCount = { comma: 0, period: 0, para: 0, splice: 0, none: 0 }
  let cur = null
  let prevKept = null

  for (const w of kept) {
    const s = Math.max(0, w.start - pad)
    const e = Math.min(duration || w.end, w.end + pad)
    if (!cur) { cur = { start: s, end: e }; prevKept = w; continue }
    const gap = w.start - prevKept.end
    let cls = w.droppedBefore ? 'splice' : pauseClass(prevKept)
    // 「换段」只在真的空了一大截时才算：段末紧跟下一句（gap 小）仍按句号处理
    if (cls === 'period' && prevKept.segLast && gap >= 1.0) cls = 'para'
    else if (cls === 'para' && gap < 1.0) cls = 'period'
    pauseCount[cls]++
    let budget, splitKeep
    if (cls === 'none') { budget = maxPause; splitKeep = breath }
    else { budget = pause[cls]; splitKeep = pause[cls] }
    if (s - cur.end <= budget) { cur.end = Math.max(cur.end, e); prevKept = w; continue }
    cur.end = Math.min(Math.max(cur.end, prevKept.end + splitKeep), s - 0.03)
    ranges.push(cur)
    cur = { start: s, end: e }
    prevKept = w
  }
  if (cur) ranges.push(cur)

  const keptDuration = ranges.reduce((n, r) => n + (r.end - r.start), 0)
  return { ranges, removed, stats: { keptDuration, pauseCount } }
}

function render(input, outFile, ranges, meta) {
  const lines = []
  lines.push(`[0:v]split=${ranges.length}${ranges.map((_, i) => `[vs${i}]`).join('')}`)
  ranges.forEach((r, i) => {
    lines.push(`[vs${i}]trim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`)
  })
  lines.push(`${ranges.map((_, i) => `[v${i}]`).join('')}concat=n=${ranges.length}:v=1:a=0[vout]`)

  lines.push(`[0:a]asplit=${ranges.length}${ranges.map((_, i) => `[as${i}]`).join('')}`)
  ranges.forEach((r, i) => {
    const d = r.end - r.start
    // 6ms 微淡入淡出，避免切点爆音
    const fade = d > 0.05
      ? `,afade=t=in:st=0:d=0.006,afade=t=out:st=${(d - 0.006).toFixed(3)}:d=0.006`
      : ''
    lines.push(`[as${i}]atrim=start=${r.start.toFixed(3)}:end=${r.end.toFixed(3)},asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0${fade}[a${i}]`)
  })
  lines.push(`${ranges.map((_, i) => `[a${i}]`).join('')}concat=n=${ranges.length}:v=0:a=1[aout]`)

  const scriptFile = path.join(path.dirname(outFile), 'filter.txt')
  fs.writeFileSync(scriptFile, lines.join(';\n'), 'utf8')
  run(FFMPEG, [
    '-y', '-i', input,
    // ffmpeg 8+ 移除了 -filter_complex_script，改用「-/选项 文件」读文件
    '-/filter_complex', scriptFile,
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    outFile,
  ])
  return scriptFile
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const input = path.resolve(args.input)
  if (!fs.existsSync(input)) throw new Error(`找不到输入: ${input}`)
  const base = path.basename(input, path.extname(input))
  const outDir = path.resolve(args.out || path.join(path.dirname(input), 'jianqi-out'))
  fs.mkdirSync(outDir, { recursive: true })

  const meta = probe(input)
  if (!meta.hasAudio) throw new Error('这个文件没有音轨，剪气口无从下手')
  console.log(`[1/4] 素材 ${meta.width}x${meta.height} ${meta.duration.toFixed(2)}s`)

  const { asr, engineInfo } = transcribe(input, outDir, args.engine)
  const words = flattenWords(asr)
  const degraded = asr.capabilities?.wordTimestamps === false
  console.log(`[2/4] ${engineInfo.label} 识别到 ${words.length} 个词块/词${degraded ? '（段级降级：切点精度较低）' : ''}`)

  let { ranges, removed, stats } = computeRanges(words, {
    duration: meta.duration, pad: args.pad, maxPause: args.maxPause, breath: args.breath,
  })

  // 再用实测音频能量把每个切点吸附到真正开口/收音的位置（不信转写时间）
  if (args.energy) {
    try {
      const env = loadEnvelope(input)
      const before = ranges.length
      ranges = refineRanges(ranges, {
        envelope: env, lead: args.pad, tail: args.pad + 0.02, duration: meta.duration,
      })
      stats = { ...stats, keptDuration: ranges.reduce((n, r) => n + (r.end - r.start), 0) }
      console.log(`[2.5/4] 能量吸附：${before} 段 → ${ranges.length} 段（门限自适应噪声底）`)
    } catch (e) {
      console.warn(`能量吸附跳过（${e.message}），按转写时间切`)
    }
  }
  const outFile = path.join(outDir, `${base}-clean.mp4`)
  const report = {
    input, output: outFile,
    model: asr.model || asr.provider?.model || engineInfo.label,
    asrEngine: engineInfo.id,
    asrProvider: asr.provider || { id: engineInfo.id, label: engineInfo.label },
    asrCapabilities: asr.capabilities || {},
    originalDuration: meta.duration, newDuration: stats.keptDuration,
    removedRatio: 1 - stats.keptDuration / meta.duration,
    ranges, removed,
    pauses: stats.pauseCount,
    transcript: (asr.segments || []).map((s) => s.text).join(''),
  }
  fs.writeFileSync(path.join(outDir, 'cuts.json'), JSON.stringify(report, null, 2), 'utf8')
  // asr.json：whisper 兼容的逐词结果（Qwen 字级时间戳已适配；render-final 与首次 SRT 生成共用）
  fs.writeFileSync(path.join(outDir, 'asr.json'), JSON.stringify(asr, null, 2), 'utf8')
  // subs-draft.srt 初稿：按保留区间把逐词时间映射到新时间线（无转场重叠，与 ChatCut 主台逐段首尾相接一致）。
  // 已存在则不覆盖，保留你人工校过的版本；要重新生成加 --reset-subs。
  const srtOut = path.join(outDir, 'subs-draft.srt')
  if (args.resetSubs || !fs.existsSync(srtOut)) {
    const cues = buildCues(ranges, asr, { gapBreak: 0.7, maxCue: 4.0, maxChars: 14 }, 0)
    const ts = (t) => {
      const ms = Math.max(0, Math.round(t * 1000))
      const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), r = ms % 1000
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`
    }
    // 相邻字幕不重叠：当前条结束不晚于下一条开始（buildCues 的 +0.14s 尾巴可能压到下一条）
    const body = cues.map((c, i) => {
      const end = i + 1 < cues.length ? Math.min(c.end, cues[i + 1].start) : c.end
      return `${i + 1}\n${ts(c.start)} --> ${ts(Math.max(c.start + 0.05, end))}\n${c.text}\n`
    }).join('\n')
    fs.writeFileSync(srtOut, body, 'utf8')
    console.log(`  字幕初稿 ${path.basename(srtOut)}：${cues.length} 条（本地改完错别字后再进 ChatCut）`)
  } else {
    console.log(`  字幕 ${path.basename(srtOut)} 已存在，保留（人工校对版不动；要重出加 --reset-subs）`)
  }
  console.log(`[3/4] 保留 ${ranges.length} 段，删 ${removed.length} 处，${meta.duration.toFixed(1)}s -> ${stats.keptDuration.toFixed(1)}s`)
  for (const r of removed.slice(0, 40)) {
    console.log(`   - ${r.start.toFixed(2)}-${r.end.toFixed(2)} "${r.text}" (${r.reason})`)
  }
  if (args.dry) {
    console.log('[4/4] --dry：只出报告，不渲染')
    return
  }
  render(input, outFile, ranges, meta)
  const after = probe(outFile)
  console.log(`[4/4] 出片 ${outFile} (${after.duration.toFixed(2)}s)`)
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) {
  try { main() } catch (e) { console.error('ERROR', e.message); process.exit(1) }
}
