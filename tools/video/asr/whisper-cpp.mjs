#!/usr/bin/env node
/**
 * whisper-cpp.mjs —— whisper.cpp 本地 CLI 适配器（复用电脑已有程序+ggml/GGUF 模型，不下载）
 *
 * [INPUT]  engineInfo（discover.mjs：exe/model）、{wav,outDir,language='zh',device}。
 * [OUTPUT] 统一契约 result（contract.mjs）；原始 JSON 复制到 <outDir>/asr/whisper-cpp.raw.json。
 * [POS]    asr/index.mjs 的备选本地引擎；解析 --output-json 的 tokens 时间戳，缺失则降级为段级时间并显式标记。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { normalizeResult, segmentWordsFallback } from './contract.mjs'

function tsMs(ts) {
  if (!ts) return NaN
  const ms = Number(ts.from_ms ?? ts.fromMs)
  if (Number.isFinite(ms)) return ms / 1000
  const s = String(ts.from ?? ts.from_timestamp ?? '')
  const m = s.match(/(\d+):(\d+):(\d+)[,.](\d+)/)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : NaN
}
function tsTo(ts, from) {
  if (!ts) return from
  const ms = Number(ts.to_ms ?? ts.toMs)
  if (Number.isFinite(ms)) return ms / 1000
  const m = String(ts.to ?? '').match(/(\d+):(\d+):(\d+)[,.](\d+)/)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : from
}

/** 把 whisper.cpp 输出 JSON 解析成统一结构；处理旧/新字段名、[_BEG_] 控制 token、标点附着。 */
export function parseWhisperCppJson(raw, { engineInfo = {}, duration } = {}) {
  const list = Array.isArray(raw?.transcription) ? raw.transcription : Array.isArray(raw?.segments) ? raw.segments : []
  const segments = []
  let allTokens = 0
  for (const Seg of list) {
    const ts = Seg.timestamps || { from_ms: Seg.start_ms, to_ms: Seg.end_ms, from: Seg.start, to: Seg.end }
    const s = tsMs(ts); let e = tsTo(ts, s)
    if (!Number.isFinite(s)) continue
    if (!Number.isFinite(e) || e < s) e = s
    const words = []
    let cur = null
    const flush = () => { if (cur && cur.word) words.push(cur); cur = null }
    for (const tok of Array.isArray(Seg.tokens) ? Seg.tokens : []) {
      const rawText = String(tok.text ?? tok.token ?? '')
      if (!rawText || /^\s*\[_[^\]]*\]\s*$/.test(rawText) || /^\[_/.test(rawText.trim())) continue
      const t0 = tsMs(tok.timestamps || { from_ms: tok.t0_ms ?? tok.start_ms, to_ms: tok.t1_ms ?? tok.end_ms, from: tok.from, to: tok.to })
      if (!Number.isFinite(t0)) continue
      let t1 = tsTo(tok.timestamps || { from_ms: tok.t0_ms ?? tok.start_ms, to_ms: tok.t1_ms ?? tok.end_ms, from: tok.from, to: tok.to }, t0)
      if (!Number.isFinite(t1) || t1 < t0) t1 = t0
      const text = rawText.replace(/^\s+/, '')
      if (!text) continue
      allTokens++
      const leadSpace = /^\s/.test(rawText)
      const isPunct = /^[，。！？、；：,.!?;:…]+$/.test(text)
      const isCJK = /[\u3400-\u9fff]/.test(text)
      if (isPunct && !cur && words.length) {
        const prev = words[words.length - 1]
        prev.word += text; prev.end = Math.max(prev.end, t1)
        continue
      }
      if (cur && (isPunct || (!leadSpace && !isCJK && /^[A-Za-z0-9'’_-]/.test(text)))) {
        cur.word += text; cur.end = Math.max(cur.end, t1)
      } else {
        flush()
        cur = { word: text, start: t0, end: Math.max(t0, t1), probability: 1 }
        if (isCJK) flush()
      }
    }
    flush()
    const text = String(Seg.text ?? words.map((w) => w.word).join('')).trim()
    if (!words.length && text) words.push(...segmentWordsFallback([{ text, start: s, end: e }]))
    if (!words.length) continue
    segments.push({ start: s, end: Math.max(e, ...words.map((w) => w.end)), text, words })
  }
  const wordLevel = allTokens > 0
  return normalizeResult({
    engine: 'whisper-cpp', language: raw?.result?.language || raw?.language || 'zh',
    text: segments.map((x) => x.text).join(''), segments,
    capabilities: { wordTimestamps: wordLevel, segmentTimestamps: true, tokenTimestamps: wordLevel },
  }, { id: 'whisper-cpp', label: 'whisper.cpp', model: path.basename(engineInfo.model || 'whisper.cpp-model'), duration })
}

export function transcribeWhisperCpp(engineInfo, { wav, outDir, language = 'zh', device = 'auto' } = {}) {
  if (!fs.existsSync(engineInfo.exe)) throw new Error(`whisper.cpp 程序不存在：${engineInfo.exe}`)
  if (!fs.existsSync(engineInfo.model)) throw new Error(`whisper.cpp 模型不存在：${engineInfo.model}`)
  const asrDir = path.join(outDir, 'asr')
  fs.mkdirSync(asrDir, { recursive: true })
  const prefix = path.join(asrDir, 'whisper-cpp-result')
  for (const suf of ['.json', '.txt', '.srt']) { try { fs.unlinkSync(prefix + suf) } catch {} }
  const args = ['-m', engineInfo.model, '-f', wav, '-l', String(language || 'zh').toLowerCase().startsWith('zh') ? 'zh' : String(language || 'auto'), '-oj', '-of', prefix, '-ml', '1', '-sow']
  if (String(device).toLowerCase() === 'cpu') args.push('-ng')
  const isBatch = /\.(cmd|bat)$/i.test(engineInfo.exe)
  const r = spawnSync(engineInfo.exe, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 1800000, windowsHide: true, shell: isBatch })
  if (r.stderr && !isBatch) process.stderr.write(r.stderr.slice(-1200) + '\n')
  if (r.error) throw new Error(`whisper.cpp 启动失败：${r.error.message}`)
  if (r.status !== 0) throw new Error(`whisper.cpp 退出码 ${r.status}：${(r.stderr || r.stdout || '').slice(-800)}`)
  const jsonPath = [prefix + '.json', path.join(asrDir, 'whisper-cpp-result.json')].find((p) => fs.existsSync(p))
  if (!jsonPath) throw new Error(`whisper.cpp 没有产出 JSON：${prefix}.json（检查该构建是否支持 -oj / -of）`)
  const text = fs.readFileSync(jsonPath, 'utf8')
  fs.writeFileSync(path.join(asrDir, 'whisper-cpp.raw.json'), text, 'utf8')
  const parsed = parseWhisperCppJson(JSON.parse(text), { engineInfo })
  if (parsed.capabilities.wordTimestamps === false) console.error('[whisper-cpp] 输出里没有可用的 token 时间戳，降级为段级时间（切气口精度会降低，建议升级 whisper.cpp 或换用词级引擎）')
  return parsed
}
