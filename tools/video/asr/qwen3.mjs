#!/usr/bin/env node
/**
 * qwen3.mjs —— Qwen3-ASR-1.7B + ForcedAligner-0.6B 适配器（现有默认方案，包装原 qwen-video-asr.mjs）
 *
 * [INPUT]  engineInfo（discover.mjs：exe/modelDir/device）、{wav,outDir,device}。
 * [OUTPUT] 统一契约 result；保持原 qwen-video-asr.mjs 产出 <outDir>/asr/asr-input.qwen.json + qwen.txt/srt/chars。
 * [POS]    asr/index.mjs 的默认适配器；不改变千问底层推理/输出格式。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { normalizeResult } from './contract.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

export function transcribeQwen3(engineInfo, { wav, outDir, device } = {}) {
  const script = path.resolve(HERE, '..', 'qwen-video-asr.mjs')
  const dev = String(device || engineInfo.device || 'auto').toLowerCase()
  const env = {
    ...process.env,
    VIDEO_HYBRID_QWEN_EXE: engineInfo.exe,
    VOICE_QWEN_MODEL_DIR: engineInfo.modelDir,
    VIDEO_HYBRID_QWEN_ROOT: path.dirname(path.dirname(engineInfo.exe)),
    VIDEO_HYBRID_QWEN_DEVICE: dev,
  }
  const r = spawnSync(process.execPath, [script, '--input', wav, '--out-dir', outDir, '--device', dev], { cwd: outDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env })
  if (r.stderr) process.stderr.write(r.stderr)
  if (r.status !== 0) throw new Error(`qwen-asr 失败：${(r.stderr || r.stdout || '').slice(-1500)}`)
  // qwen-video-asr 以输入 wav 的文件名（去扩展名）命名输出；jianqi 的 wav 叫 asr-input.wav，通用调用可能叫别的名字
  const stem = path.basename(wav, path.extname(wav))
  const jsonPath = path.join(outDir, 'asr', `${stem}.qwen.json`)
  if (!fs.existsSync(jsonPath)) throw new Error(`qwen-asr 没产出 JSON：${jsonPath}`)
  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  return normalizeResult(raw, { id: 'qwen3', label: 'Qwen3-ASR-1.7B + ForcedAligner-0.6B', model: raw.engine || 'qwen3-asr-1.7b' })
}
