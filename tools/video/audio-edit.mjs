/**
 * [INPUT]  源视频/音频文件路径 + 已保留的词（含 raw 原文与 segLast 段末标记）
 * [OUTPUT] 音频能量包络；按标点分配停顿预算的保留区间；按实测声音起落吸附的区间边缘
 * [POS]    video-hybrid 剪辑链的「声音真值」层：不信任转写时间，用 ffmpeg 解出来的波形定边界
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 *
 * 为什么要这一层：
 * - 转写的时间戳是模型的估计，常比真实开口早 0.05–0.15s，直接按它切会切掉字头或留半截气口。
 * - 一律压成 0.25s「呼吸」会把逗号停顿和句号停顿抹平，听感变成机关枪；按标点给预算是人耳的习惯。
 */
import { FFMPEG, FFPROBE } from './runtime-config.mjs'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'


/** 停顿预算（秒）。改这里等于改全片听感。 */
export const PAUSE = {
  comma: 0.40,   // ，、；：—— 句内喘气
  period: 0.55,  // 。！？—— 句末
  para: 0.70,    // 段落/话题切换
  splice: 0.04,  // 删掉口癖后的拼接，几乎不能有缝
}

const P_COMMA = /[，,、；;：:]$/
const P_PERIOD = /[。.！!？?…]$/

/**
 * 按词尾标点（没有标点就看是不是段末）判定这个停顿该给多少。
 * @param {{raw?:string, segLast?:boolean}} w 停顿前面的那个词
 * @returns {'comma'|'period'|'para'|'none'}
 */
export function pauseClass(w) {
  const raw = String(w?.raw ?? w?.text ?? '').trim()
  if (P_PERIOD.test(raw)) return 'period'
  if (P_COMMA.test(raw)) return 'comma'
  if (w?.segLast) return 'para'
  return 'none'
}

/**
 * 解出整条音轨的 RMS 包络。
 * @returns {{hop:number, db:Float32Array, duration:number, peak:number}}
 */
export function loadEnvelope(file, { hop = 0.01, rate = 8000 } = {}) {
  const res = spawnSync(FFMPEG, [
    '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate),
    '-f', 's16le', '-',
  ], { maxBuffer: 1 << 30 })
  if (res.status !== 0 || !res.stdout?.length) {
    throw new Error(`取音频能量失败：${res.stderr?.toString().slice(0, 300) || '空输出'}`)
  }
  const pcm = res.stdout
  const per = Math.max(1, Math.round(rate * hop))
  const n = Math.floor(pcm.length / 2 / per)
  const db = new Float32Array(n)
  let peak = 0
  for (let i = 0; i < n; i++) {
    let sum = 0
    const base = i * per * 2
    for (let k = 0; k < per; k++) {
      const v = pcm.readInt16LE(base + k * 2) / 32768
      sum += v * v
    }
    const rms = Math.sqrt(sum / per)
    if (rms > peak) peak = rms
    db[i] = rms > 1e-6 ? 20 * Math.log10(rms) : -120
  }
  return { hop, db, duration: n * hop, peak }
}

/** 噪声底：取包络的 20 分位，抬起 8dB 当门限。静音室和室内麦都能自适应。 */
function gate(env) {
  const sorted = Float32Array.from(env.db).sort()
  const floor = sorted[Math.floor(sorted.length * 0.2)] ?? -120
  return Math.min(Math.max(floor + 8, -55), -28)
}

/**
 * 把一个估计边界吸附到真实的声音起落。
 * start：先往后找（转写普遍说早，声音在后），找不到才往前回探。
 * end：先往前找（声音尾巴在 t 之前），再往后补。
 * @returns {number|null} 吸附后的时间；附近没有声音就返回 null（调用方保留原值，别再补 pad）
 */
export function snapEdge(env, t, dir, { search = 0.12, thresh } = {}) {
  const g = thresh ?? gate(env)
  const hop = env.hop
  const at = (sec) => Math.max(0, Math.min(env.db.length - 1, Math.round(sec / hop)))
  const loud = (i) => env.db[i] > g
  const iT = at(t)
  const nSearch = Math.max(1, Math.round(search / hop))

  if (dir === 'start') {
    for (let i = iT; i <= Math.min(env.db.length - 1, iT + nSearch); i++) if (loud(i)) return i * hop
    for (let i = iT - 1; i >= Math.max(0, iT - nSearch); i--) if (loud(i)) return i * hop
    return null
  }
  for (let i = iT; i >= Math.max(0, iT - nSearch); i--) if (loud(i)) return (i + 1) * hop
  for (let i = iT + 1; i <= Math.min(env.db.length - 1, iT + nSearch); i++) if (loud(i)) return (i + 1) * hop
  return null
}

/**
 * 按实测能量把区间两端吸附到真实开口/收音位置。
 * 语义是「只补不削」：取 min/max，绝不会把按标点算好的停顿又缩回去。
 * @param {Array<{start:number,end:number}>} ranges computeRanges 出来的区间
 * @param {object} opt
 */
export function refineRanges(ranges, opt = {}) {
  const {
    envelope: env = null, lead = 0.10, tail = 0.12, search = 0.12, duration = null,
  } = opt
  if (!ranges.length) return ranges
  if (!env) return ranges

  // 两趟：先把每段的左端吸附好，再用「下一段的左端」夹住本段右端。
  // 否则右端搜索窗会跨过段间的静音、落到下一个词的声音上，把停顿吃掉。
  const starts = ranges.map((r) => {
    const snapped = snapEdge(env, r.start, 'start', { search })
    return snapped == null ? r.start : Math.max(0, Math.min(r.start, snapped - lead))
  })
  const out = ranges.map((r, i) => {
    const snapped = snapEdge(env, r.end, 'end', { search })
    // 右端附近没声音说明这里本来就是停顿，别再拿 tail 去撑——那会吃掉标点算好的留白
    let e = snapped == null ? r.end : Math.max(r.end, snapped + tail)
    if (i < ranges.length - 1) e = Math.min(e, Math.max(starts[i + 1] - 0.01, r.start + 0.05))
    if (duration != null) e = Math.min(duration, e)
    return { start: Number(starts[i].toFixed(3)), end: Number(e.toFixed(3)) }
  })
  // 压平残余重叠
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].end) out[i].start = Number((out[i - 1].end + 0.01).toFixed(3))
    if (out[i].end <= out[i].start) out[i].end = Number((out[i].start + 0.05).toFixed(3))
  }
  return out.filter((r) => r.end > r.start)
}

/**
 * 取音频时长（秒），失败就 null。
 */
export function audioDuration(file) {
  const res = spawnSync(FFPROBE, [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
  ])
  const n = Number(String(res.stdout || '').trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

export function fileExists(p) {
  try { return fs.existsSync(p) } catch { return false }
}
