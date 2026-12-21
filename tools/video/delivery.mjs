#!/usr/bin/env node
/**
 * delivery.mjs —— 生成《交付说明.md》：这一版剪了什么、哪句要复查，用户不必重看全片
 *
 * [INPUT] --work 工作目录（内含 cuts.json / asr.json / render-stats.json / project.json / state.json）
 *         --video 成片路径（缺省取 render-stats.json 的 output）
 * [OUTPUT] <work>/交付说明.md + stdout 的 JSON 摘要
 * [POS] tools/video 下的独立 CLI；hybrid.mjs 在 full / apply 之后调用，也可单独跑
 * [PROTOCOL] 变更时更新此头部，然后检查 AGENTS.md
 *
 * 数据来源只有两份：cuts.json（删了什么、保留哪些段）和 asr.json（词级时间戳与置信度）。
 * 不做任何推测——算不出来的字段就不写，宁可少说一句。
 */
import { FFPROBE } from './runtime-config.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'


/** 成片规格以实测为准：render-stats.json 可能来自上一次渲染，不可全信 */
function probeVideo(file) {
  if (!fs.existsSync(file)) return null
  const r = spawnSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (r.status !== 0) return null
  try {
    const j = JSON.parse(r.stdout)
    const v = (j.streams || []).find((s) => s.codec_type === 'video')
    const raw = v?.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v?.r_frame_rate
    const fps = raw?.includes('/') ? Number(raw.split('/')[0]) / Number(raw.split('/')[1]) : Number(raw || 0)
    return {
      duration: Number(j.format?.duration ?? 0),
      width: v?.width, height: v?.height,
      fps: Number.isFinite(fps) ? Number(fps.toFixed(3)) : 0,
      bytes: Number(j.format?.size ?? fs.statSync(file).size),
    }
  } catch { return null }
}

function parseArgs(argv) {
  const a = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = argv[i + 1]
    if (k === '--work') { a.work = v; i++ }
    else if (k === '--cuts') { a.cuts = v; i++ }
    else if (k === '--video') { a.video = v; i++ }
    else if (k === '--title') { a.title = v; i++ }
    else if (k === '--version') { a.version = Number(v); i++ }
  }
  if (!a.work) throw new Error('缺 --work')
  a.work = path.resolve(a.work)
  return a
}

const readJson = (file, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

const fmtTime = (t) => {
  const s = Math.max(0, t)
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${r.toFixed(1).padStart(4, '0')}`
}

const fmtDur = (t) => (t >= 60 ? fmtTime(t) : `${t.toFixed(1)}s`)

const cleanWord = (w) => String(w ?? '').replace(/[。，,、！？!?；;：:\s…\-—"'“”]/g, '')

/** 词按时间排序，标出每个词是否被删，用于算停顿与语速 */
function flattenWords(asr) {
  const out = []
  for (const seg of asr?.segments || []) {
    for (const w of seg.words || []) {
      const text = cleanWord(w.word)
      if (!text) continue
      out.push({ text, start: Number(w.start ?? 0), end: Number(w.end ?? 0), p: Number(w.probability ?? 1) })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const work = args.work
  const cutsFile = path.resolve(args.cuts || path.join(work, 'cuts.json'))
  const cuts = readJson(cutsFile)
  if (!cuts) throw new Error(`找不到 ${cutsFile}，先跑听写`)
  const asr = readJson(path.join(work, 'asr.json'))
  const stats = readJson(path.join(work, 'render-stats.json'), {})
  const proj = readJson(path.join(work, 'project.json'), {})
  const state = readJson(path.join(work, 'state.json'), {})

  const ranges = cuts.ranges || []
  const removed = cuts.removed || []
  const version = args.version ?? state.version ?? 0
  const title = args.title || proj.title || path.basename(work)
  const video = path.resolve(args.video || stats.output || path.join(work, `final-v${version}.mp4`))

  const srcDur = Number(cuts.originalDuration || stats.sourceDuration || 0)
  const actual = probeVideo(video)
  const outDur = Number(actual?.duration || stats.actualDuration || cuts.newDuration || 0)
  const plannedDur = Number(stats.plannedDuration || ranges.reduce((n, r) => n + (r.end - r.start), 0))
  const removedDur = Math.max(0, srcDur - outDur)
  const cutPct = srcDur ? (removedDur / srcDur) * 100 : 0
  const bytes = actual?.bytes ?? (fs.existsSync(video) ? fs.statSync(video).size : 0)
  const outFps = actual?.fps || stats.fps
  const outW = actual?.width || stats.width
  const outH = actual?.height || stats.height

  // ---- 删除明细：按 reason 归并 ----
  const buckets = new Map()
  for (const r of removed) {
    const key = String(r.reason || '其他').replace(/\(.*\)/, '')
    const b = buckets.get(key) || { count: 0, dur: 0, samples: [] }
    b.count += 1
    b.dur += Math.max(0, Number(r.end ?? 0) - Number(r.start ?? 0))
    if (b.samples.length < 8) b.samples.push(r)
    buckets.set(key, b)
  }
  // ---- 语速：每段字数 / 段时长 ----
  const words = flattenWords(asr)
  const removedKey = new Set(removed.map((r) => `${Number(r.start).toFixed(2)}-${Number(r.end).toFixed(2)}`))
  const isRemoved = (w) => removedKey.has(`${w.start.toFixed(2)}-${w.end.toFixed(2)}`)

  const segRates = ranges.map((r, i) => {
    const dur = Math.max(0.01, r.end - r.start)
    let chars = 0
    for (const w of words) if (w.start >= r.start - 0.05 && w.start < r.end + 0.05 && !isRemoved(w)) chars += w.text.length
    return { index: i + 1, start: r.start, dur, chars, rate: chars / dur }
  })
  const totalChars = segRates.reduce((n, s) => n + s.chars, 0)
  const overallRate = outDur ? totalChars / outDur : 0
  const slow = segRates.filter((s) => s.chars >= 6 && s.rate < 2.5)
  const fast = segRates.filter((s) => s.chars >= 6 && s.rate > 8)

  // ---- 长停顿压缩：同一保留区间内、相邻保留词之间 > 0.45s 的间隙 ----
  // 跨区间的间隙是切点，不是压缩，不计入
  const MAX_PAUSE = 0.45
  const rangeOf = (t) => ranges.findIndex((r) => t >= r.start - 0.001 && t <= r.end + 0.001)
  let bigGaps = 0
  let gapSaved = 0
  for (let i = 1; i < words.length; i++) {
    const a = words[i - 1]
    const b = words[i]
    if (isRemoved(a) || isRemoved(b)) continue
    const ri = rangeOf(a.start)
    if (ri < 0 || ri !== rangeOf(b.start)) continue
    const gap = b.start - a.end
    if (gap > MAX_PAUSE) { bigGaps += 1; gapSaved += gap - 0.25 }
  }

  // ---- 需复查 ----
  const review = []
  for (const r of removed) {
    if (/^疑似语气词/.test(String(r.reason))) {
      review.push(`第 ${Number(r.start).toFixed(1)}s 「${r.text ?? r.word ?? ''}」被判疑似语气词（${r.reason}）→ 若原意是正经词，回听这一处`)
    }
  }
  for (const s of segRates) {
    if (s.dur < 0.5 && s.chars > 0) review.push(`第 ${s.index} 段只有 ${s.dur.toFixed(2)}s（${fmtTime(s.start)}）→ 可能被切得太碎`)
  }
  for (const s of slow) review.push(`第 ${s.index} 段语速 ${s.rate.toFixed(1)} 字/秒（${fmtTime(s.start)}）→ 偏慢，可考虑再剪或加速`)
  for (const s of fast) review.push(`第 ${s.index} 段语速 ${s.rate.toFixed(1)} 字/秒（${fmtTime(s.start)}）→ 偏快，字幕可能跟不上`)
  const shownReview = review.slice(0, 12)

  // ---- 组装 Markdown ----
  const L = []
  L.push(`# 交付说明 · ${title} · 第 ${version} 版`, '')
  L.push('## 成片', '')
  L.push(`- 文件：\`${video}\``)
  L.push(`- 时长：${fmtTime(outDur)}（源 ${fmtTime(srcDur)}，删 ${removedDur.toFixed(1)}s / ${cutPct.toFixed(1)}%）`)
  if (bytes) L.push(`- 体积：${(bytes / 1024 / 1024).toFixed(1)} MB`)
  if (outW) L.push(`- 规格：${outW}x${outH} · ${outFps ?? '?'}fps（源 ${stats.sourceFps ?? '?'}fps）· h264 crf18 · aac 192k`)
  if (stats.renderSeconds) L.push(`- 渲染：${stats.renderSeconds}s（一次编码，从原片重渲）`)
  L.push('')

  L.push('## 剪了什么', '')
  L.push(`- ${ranges.length} 段 / ${Math.max(0, ranges.length - 1)} 个切点 / 切点 ${stats.transition ?? 0.3}s 叠化`)
  const overlapNote = plannedDur - outDur > 0.15 && ranges.length > 1
    ? `（${ranges.length - 1} 个切点叠化各吃掉 ${stats.transition ?? 0.3}s，属正常）`
    : ''
  L.push(`- 规划时长 ${fmtDur(plannedDur)}，实际成片 ${fmtDur(outDur)}${overlapNote}`)
  if (removed.length) {
    L.push(`- 删除 ${removed.length} 处`, '')
    L.push('| 类别 | 次数 | 累计 | 例 |', '| --- | --- | --- | --- |')
    for (const [k, b] of [...buckets.entries()].sort((x, y) => y[1].count - x[1].count)) {
      const samples = b.samples.slice(0, 3).map((r) => `${fmtTime(Number(r.start))}「${r.text ?? r.word ?? ''}」`).join('、')
      L.push(`| ${k} | ${b.count} | ${b.dur.toFixed(1)}s | ${samples} |`)
    }
    L.push('')
  } else {
    L.push('- 删除 0 处')
  }
  if (bigGaps) L.push(`- 长停顿压缩 ${bigGaps} 处（>${MAX_PAUSE}s 压到 0.25s，省 ${gapSaved.toFixed(1)}s）`)
  const pz = cuts.pauses
  if (pz && (pz.comma || pz.period || pz.para || pz.splice)) {
    L.push(`- 停顿按标点给：逗号 ${pz.comma || 0} 处×0.40s / 句号 ${pz.period || 0} 处×0.55s`
      + ` / 换段 ${pz.para || 0} 处×0.70s / 口癖拼接 ${pz.splice || 0} 处×0.04s`)
  }

  L.push('', '## 语速', '')
  L.push(`- 整体 ${overallRate.toFixed(1)} 字/秒（正常口播 3.5–5.5）`)
  if (slow.length) L.push(`- 偏慢：${slow.slice(0, 6).map((s) => `第 ${s.index} 段 ${s.rate.toFixed(1)}`).join('、')}`)
  if (fast.length) L.push(`- 偏快：${fast.slice(0, 6).map((s) => `第 ${s.index} 段 ${s.rate.toFixed(1)}`).join('、')}`)
  if (!slow.length && !fast.length) L.push('- 无异常段')

  if (stats.cues) L.push('', '## 字幕', '', `- ${stats.cues} 条（字号 ${stats.fontSize ?? proj.subtitles?.fontSize ?? 54}）`)

  L.push('', '## 需复查', '')
  if (shownReview.length) for (const s of shownReview) L.push(`- ${s}`)
  else L.push('- 无')
  if (review.length > shownReview.length) L.push(`- （另有 ${review.length - shownReview.length} 条同类问题未列出）`)

  const last = (state.history || []).slice(-1)[0]
  if (last) {
    L.push('', '## 本版来历', '')
    L.push(`- ${last.mode} · ${last.at || ''}${last.patched != null ? ` · 改了 ${last.patched} 条字幕` : ''}`)
  }

  const md = L.join('\n') + '\n'
  const mdFile = path.join(work, '交付说明.md')
  fs.writeFileSync(mdFile, md, 'utf8')
  console.log(JSON.stringify({
    file: mdFile, version, title, outDur: Number(outDur.toFixed(2)), srcDur: Number(srcDur.toFixed(2)),
    ranges: ranges.length, removed: removed.length, cues: stats.cues ?? null,
    overallRate: Number(overallRate.toFixed(2)), review: review.length, bytes,
  }, null, 2))
}

try { main() } catch (e) { console.error('ERROR', e.message); process.exit(1) }
