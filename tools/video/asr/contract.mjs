#!/usr/bin/env node
/**
 * contract.mjs —— 本地听写引擎统一输出约定（与具体模型无关）
 *
 * [INPUT]  各引擎原始结果 -> 规范化为 {engine, provider, capabilities, language, text, segments[].words[]}。
 * [OUTPUT] normalizeResult() / validateResult()；失败抛带原因的 Error（绝不让坏时间戳流进切点/字幕）。
 * [POS]    tools/video/asr 的公共契约；jianqi.mjs 只看这里定义的 segments/words，不再关心底层是千问还是别的本地模型。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 *
 * 统一结构（兼容旧 whisper 风格）：
 *   {
 *     engine: 'qwen3-asr-1.7b' | 'whisper.cpp' | 'faster-whisper',
 *     provider: { id, label, model? },
 *     capabilities: { wordTimestamps: boolean, segmentTimestamps: true, punctuation?: boolean },
 *     language, text,
 *     segments: [{ id, start, end, text, words: [{ word, start, end, probability? }] }]
 *   }
 * 单位一律为秒（与旧 asr.json 一致）；word 保留标点/空格，切点层自己清洗。
 */

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)

/** 把“按段给时间、没有逐词时间”的段拆成可用词块：按标点/长度切块并在这段内线性分配时间。
 *  这是基础档降级：只用于没有词级时间戳的兼容引擎，精度不如字级对齐，会在 capabilities 标记。 */
export function segmentWordsFallback(segments, { maxChars = 10 } = {}) {
  const out = []
  for (const seg of segments || []) {
    const text = String(seg.text || '').trim()
    const s = num(seg.start), e = num(seg.end)
    if (!text || !Number.isFinite(s) || !Number.isFinite(e) || e < s) continue
    const pieces = []
    let buf = ''
    for (const ch of text) {
      buf += ch
      if (/[，。！？!?；;、,.…]/.test(ch) || buf.length >= maxChars) { pieces.push(buf); buf = '' }
    }
    if (buf) pieces.push(buf)
    const totalChars = pieces.reduce((n, p) => n + p.length, 0) || 1
    const dur = Math.max(0, e - s)
    let t = s
    for (const p of pieces) {
      const d = dur * (p.length / totalChars)
      out.push({ word: p, start: t, end: Math.min(e, t + d), probability: 0 })
      t += d
    }
  }
  return out
}

/** 规范化：清理空词，确保时间有限且 end>=start，按段/词时间稳定排序。 */
export function normalizeResult(raw, meta = {}) {
  if (!raw || !Array.isArray(raw.segments)) throw new Error(`${meta.id || '引擎'} 输出缺少 segments 数组`)
  let wordCount = 0
  const segments = []
  for (const seg of raw.segments) {
    const s = num(seg.start), e = num(seg.end)
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue
    const words = []
    for (const w of Array.isArray(seg.words) ? seg.words : []) {
      const text = String(w.word ?? w.text ?? '')
      if (!text.trim()) continue
      const ws = num(w.start), we = num(w.end)
      if (!Number.isFinite(ws) || !Number.isFinite(we)) continue
      words.push({
        word: text,
        start: Math.max(0, ws),
        end: Math.max(Math.max(0, ws), we),
        ...(Number.isFinite(num(w.probability)) ? { probability: num(w.probability) } : {}),
      })
      wordCount++
    }
    if (!words.length) continue
    segments.push({
      id: segments.length,
      start: Math.min(s, ...words.map((w) => w.start)),
      end: Math.max(e, ...words.map((w) => w.end)),
      text: String(seg.text ?? words.map((w) => w.word).join('')).trim(),
      words,
    })
  }
  if (!segments.length || !wordCount) throw new Error(`${meta.id || '引擎'} 没产出任何带有效时间戳的词（无法生成字幕/切点）`)
  const wordTimestamps = raw.capabilities?.wordTimestamps !== false
  const out = {
    engine: raw.engine || meta.engine || meta.id,
    provider: { id: meta.id || raw.provider?.id || 'unknown', label: meta.label || raw.provider?.label || meta.id, ...(meta.model ? { model: meta.model } : {}) },
    capabilities: { wordTimestamps, segmentTimestamps: true, ...(raw.capabilities || {}) },
    language: raw.language || meta.language || 'zh',
    text: String(raw.text ?? segments.map((s) => s.text).join('')).trim(),
    segments,
  }
  if (raw.deviceUsed) out.deviceUsed = raw.deviceUsed
  if (raw.model) out.model = raw.model
  validateResult(out, meta)
  return out
}

/** 验收输出：至少一段一个词；时间有限、递增、不越界超过容差；返回统计给界面/交付记录。 */
export function validateResult(result, { duration } = {}) {
  let prev = -0.001, words = 0, maxEnd = 0
  for (const seg of result.segments || []) {
    if (!Array.isArray(seg.words) || !seg.words.length) throw new Error('听写结果有段没有词')
    for (const w of seg.words) {
      if (!String(w.word || '').trim()) throw new Error('听写结果有空白词')
      if (!Number.isFinite(w.start) || !Number.isFinite(w.end) || w.end < w.start - 0.001) throw new Error(`听写时间戳非法：${w.word} ${w.start}-${w.end}`)
      if (w.start < prev - 0.05) throw new Error(`听写时间戳倒退：${w.word} start=${w.start} prev=${prev}`)
      if (duration && w.end > duration + 2.5) throw new Error(`听写时间戳越界：${w.word} end=${w.end} > 音频 ${duration}`)
      prev = w.start; maxEnd = Math.max(maxEnd, w.end); words++
    }
  }
  if (!words) throw new Error('听写结果没有任何词')
  return { segments: result.segments.length, words, maxEnd }
}

/** 把各引擎零散的字/词时间戳收成统一结构；入口适配器可自选分组策略。 */
export function buildProviderResult({ id, label, engine, model, language, segments, text, capabilities, deviceUsed }) {
  return normalizeResult({ engine, language, text, segments, capabilities: capabilities || { wordTimestamps: true }, deviceUsed, model }, { id, label, model })
}
