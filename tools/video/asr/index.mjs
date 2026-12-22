#!/usr/bin/env node
/**
 * asr/index.mjs —— 本地听写统一入口：发现/选择引擎 → 适配器 → 校验统一结果
 *
 * [INPUT]  transcribeAudio({wav,outDir,engine='auto',device,language='zh',installRoot})；wav 为 16k 单声道。
 * [OUTPUT] {result(统一契约 asr.json 内容), engineInfo, discovery, stats}；无可用引擎时抛清晰错误，不触碰 ChatCut。
 * [POS]    jianqi.mjs 的唯一听写入口；新增模型只需写 adapter 并在 discover.mjs 登记。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { discoverAsr, ENGINE_IDS } from './discover.mjs'
import { validateResult } from './contract.mjs'
import { transcribeQwen3 } from './qwen3.mjs'
import { transcribeWhisperCpp } from './whisper-cpp.mjs'
import { transcribeFasterWhisper } from './faster-whisper.mjs'

export { discoverAsr, validateResult }
export const ADAPTERS = {
  qwen3: { label: 'Qwen3-ASR-1.7B + ForcedAligner-0.6B', run: transcribeQwen3 },
  'whisper-cpp': { label: 'whisper.cpp', run: transcribeWhisperCpp },
  'faster-whisper': { label: 'faster-whisper（Python）', run: transcribeFasterWhisper },
}

export function transcribeAudio({ wav, outDir, engine = 'auto', device, language = 'zh', installRoot } = {}) {
  if (!wav || !fs.existsSync(wav)) throw new Error(`听写输入 wav 不存在：${wav || '(空)'}`)
  if (!outDir) throw new Error('transcribeAudio 缺 outDir')
  fs.mkdirSync(outDir, { recursive: true })
  const discovery = discoverAsr({ engine, installRoot })
  const info = discovery.selected ? discovery.engines.find((e) => e.id === discovery.selected) : null
  if (!info || !info.available) {
    const why = discovery.engines.map((e) => `${e.id}：${e.available ? '可用' : e.reason}`).join('；')
    const req = discovery.requested !== 'auto' ? `指定的听写引擎 ${discovery.requested} 不可用` : '本机没有检测到可用的本地听写引擎'
    throw new Error(`${req}。${why}。请装任一兼容本地引擎：重跑安装器时若没有现成引擎，会按电脑配置推荐并准备轻量 whisper.cpp（base/small/large-v3-turbo）；也可显式 -AsrPreset qwen3（约2.3GB）或配置已有 whisper.cpp/faster-whisper。不会退回 ChatCut 免费转录。`)
  }
  const adapter = ADAPTERS[info.id]
  if (!adapter) throw new Error(`没有为听写引擎 ${info.id} 注册适配器`)
  const result = adapter.run(info, { wav, outDir, language, device })
  // 适配器内部已 normalize；这里再保证最终出口不过坏数据，并挂上选择证据
  const stats = validateResult(result)
  const final = {
    ...result,
    provider: { id: info.id, label: info.label, ...(result.provider?.model || result.model ? { model: result.provider?.model || result.model } : {}) },
    capabilities: { ...(result.capabilities || {}), local: true },
  }
  return { result: final, engineInfo: info, discovery, stats }
}
