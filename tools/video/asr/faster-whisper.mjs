#!/usr/bin/env node
/**
 * faster-whisper.mjs —— 复用电脑已有 faster-whisper（Python 包 + 本地 CTranslate2 模型）的适配器
 *
 * [INPUT]  engineInfo（discover.mjs：python/model/device）、{wav,outDir,language='zh'}。
 * [OUTPUT] 统一契约 result；原始输出存 <outDir>/asr/faster-whisper.raw.json。
 * [POS]    asr/index.mjs 的备选本地引擎；只调用已有 python + faster_whisper，绝不 pip install、绝不联网下载模型。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { normalizeResult, segmentWordsFallback } from './contract.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

export function parseFasterWhisperRaw(raw, { engineInfo = {}, duration } = {}) {
  const segments = []
  let hasWords = 0
  for (const seg of raw?.segments || []) {
    const s = Number(seg.start), e = Number(seg.end)
    if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) continue
    let words = []
    for (const w of Array.isArray(seg.words) ? seg.words : []) {
      const text = String(w.word ?? '')
      const ws = Number(w.start), we = Number(w.end)
      if (!text.trim() || !Number.isFinite(ws) || !Number.isFinite(we) || we < ws - 0.001) continue
      words.push({ word: text, start: Math.max(0, ws), end: Math.max(Math.max(0, ws), we), ...(Number.isFinite(Number(w.probability)) ? { probability: Number(w.probability) } : {}) })
      hasWords++
    }
    if (!words.length) words = segmentWordsFallback([{ text: seg.text, start: s, end: e }])
    if (!words.length) continue
    segments.push({ start: s, end: Math.max(e, ...words.map((w) => w.end)), text: String(seg.text || '').trim(), words })
  }
  return normalizeResult({
    engine: 'faster-whisper', language: raw?.language || 'zh', text: segments.map((s) => s.text).join(''), segments,
    capabilities: { wordTimestamps: hasWords > 0, segmentTimestamps: true, vocabularyWordBoundary: hasWords > 0 },
    deviceUsed: raw?.deviceUsed,
  }, { id: 'faster-whisper', label: 'faster-whisper（Python）', model: engineInfo.model ? path.basename(engineInfo.model) : raw?.model, duration })
}

export function transcribeFasterWhisper(engineInfo, { wav, outDir, language = 'zh', device } = {}) {
  if (!engineInfo.python || !fs.existsSync(engineInfo.python)) throw new Error(`faster-whisper 的 Python 不存在：${engineInfo.python || '(空)'}`)
  if (!engineInfo.model || !fs.existsSync(engineInfo.model)) throw new Error(`faster-whisper 的本地模型不存在：${engineInfo.model || '(空)'}`)
  const asrDir = path.join(outDir, 'asr')
  fs.mkdirSync(asrDir, { recursive: true })
  const rawPath = path.join(asrDir, 'faster-whisper.raw.json')
  const worker = path.join(HERE, 'faster_whisper_worker.py')
  const pyArgs = [worker, '--input', wav, '--model', engineInfo.model, '--out', rawPath, '--language', language || 'zh', '--device', device || engineInfo.device || 'auto', '--compute', 'auto']
  const isBatch = /\.(cmd|bat)$/i.test(engineInfo.python)
  const r = spawnSync(engineInfo.python, pyArgs, {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 1800000, windowsHide: true, shell: isBatch,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  })
  if (r.stderr) process.stderr.write(r.stderr.slice(-1200) + '\n')
  if (r.error) throw new Error(`faster-whisper 启动失败：${r.error.message}`)
  if (r.status !== 0) throw new Error(`faster-whisper 退出码 ${r.status}：${(r.stderr || r.stdout || '').slice(-800)}`)
  if (!fs.existsSync(rawPath)) throw new Error(`faster-whisper 没有产出结果 JSON：${rawPath}`)
  const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'))
  const parsed = parseFasterWhisperRaw(raw, { engineInfo })
  if (parsed.capabilities.wordTimestamps === false) console.error('[faster-whisper] 输出没有词级时间戳，降级为段级时间（切气口精度降低）')
  return parsed
}
