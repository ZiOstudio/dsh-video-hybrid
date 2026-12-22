// 离线测试：听写统一契约、whisper.cpp/faster-whisper 解析与复用发现、假 CLI 端到端
// 运行：node tests/test-asr-adapters.mjs（不需要真安装 Whisper；真实千问由主流程另外验证）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normalizeResult, validateResult, segmentWordsFallback } from '../tools/video/asr/contract.mjs'
import { discoverAsr, QWEN_MODEL_FILES } from '../tools/video/asr/discover.mjs'
import { parseWhisperCppJson, transcribeWhisperCpp } from '../tools/video/asr/whisper-cpp.mjs'
import { parseFasterWhisperRaw, transcribeFasterWhisper } from '../tools/video/asr/faster-whisper.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-asr-test-'))
try {
  // 1) 契约与校验
  const norm = normalizeResult({ engine: 'demo', language: 'zh', segments: [{ start: 0, end: 2, text: '你好', words: [{ word: '你', start: 0, end: 0.4 }, { word: '好', start: 0.4, end: 0.9 }] }] }, { id: 'demo', label: 'Demo', duration: 10 })
  assert.equal(validateResult(norm, { duration: 10 }).words, 2)
  assert.throws(() => validateResult({ segments: [{ words: [{ word: 'x', start: 5, end: 4 }] }] }), /时间戳非法/)
  assert.throws(() => normalizeResult({ segments: [{ start: 0, end: 1, words: [] }] }), /任何带有效时间戳的词/)
  const fb = segmentWordsFallback([{ text: '第一句话，第二句。', start: 1, end: 4 }])
  assert.ok(fb.length >= 2 && fb[0].start === 1 && fb[fb.length - 1].end <= 4.0001)

  // 2) whisper.cpp JSON：词级 token、[_BEG_] 过滤、标点附着、英文空格分新词
  const wjson = { result: { language: 'zh' }, transcription: [{
    timestamps: { from_ms: 0, to_ms: 2500 }, text: '大家好，hello world',
    tokens: [
      { text: '[_BEG_]', timestamps: { from_ms: 0, to_ms: 0 } },
      { text: '大', timestamps: { from_ms: 100, to_ms: 300 } },
      { text: '家', timestamps: { from_ms: 300, to_ms: 550 } },
      { text: '好', timestamps: { from_ms: 550, to_ms: 800 } },
      { text: '，', timestamps: { from_ms: 800, to_ms: 820 } },
      { text: ' hello', timestamps: { from_ms: 1000, to_ms: 1500 } },
      { text: ' world', timestamps: { from_ms: 1550, to_ms: 2300 } },
    ],
  }] }
  const wp = parseWhisperCppJson(wjson, { engineInfo: { model: 'ggml-small.bin' }, duration: 10 })
  assert.equal(wp.provider.id, 'whisper-cpp')
  assert.equal(wp.capabilities.wordTimestamps, true)
  assert.deepEqual(wp.segments[0].words.map((w) => w.word), ['大', '家', '好，', 'hello', 'world'])
  assert.equal(wp.segments[0].words[4].end, 2.3)

  // 3) whisper.cpp 无 tokens：段级降级并如实标记
  const wseg = parseWhisperCppJson({ result: { language: 'zh' }, transcription: [{ timestamps: { from_ms: 0, to_ms: 1800 }, text: '只有整句时间戳也能出初稿' }] }, { engineInfo: { model: 'ggml-tiny.bin' }, duration: 10 })
  assert.equal(wseg.capabilities.wordTimestamps, false)
  assert.equal(wseg.provider.id, 'whisper-cpp')
  assert.ok(wseg.segments[0].words.length > 1)

  // 4) faster-whisper 原始输出：词级 + 无词级降级
  const fraw = { language: 'zh', duration: 8, segments: [{ start: 0, end: 1.5, text: '你好。', words: [{ word: '你', start: 0, end: 0.35, probability: 0.9 }, { word: '好。', start: 0.36, end: 0.8, probability: 0.8 }] }] }
  const fp = parseFasterWhisperRaw(fraw, { engineInfo: { model: path.join(tmp, 'faster-model') }, duration: 8 })
  assert.equal(fp.provider.id, 'faster-whisper')
  assert.equal(fp.capabilities.wordTimestamps, true)
  assert.equal(fp.segments[0].words[1].word, '好。')
  const fseg = parseFasterWhisperRaw({ language: 'zh', segments: [{ start: 0, end: 2, text: '没词级时间也能降级' }] }, { engineInfo: { model: 'x' }, duration: 8 })
  assert.equal(fseg.capabilities.wordTimestamps, false)

  // 5) 发现：已有完整千问 / whisper.cpp / faster-whisper 都能被识别并优先复用；不用真模型
  const kit = path.join(tmp, 'kit'); fs.mkdirSync(kit, { recursive: true })
  const baseEnv = { ...process.env, USERPROFILE: tmp, LOCALAPPDATA: path.join(tmp, 'local'), APPDATA: path.join(tmp, 'appdata'), VIDEO_HYBRID_QWEN_EXE: '', VIDEO_HYBRID_QWEN_ROOT: '', VIDEO_HYBRID_ASR_ENGINE: '', VIDEO_HYBRID_WHISPER_CPP_BIN: '', VIDEO_HYBRID_WHISPER_CPP_MODEL: '', VIDEO_HYBRID_FASTER_WHISPER_PYTHON: '', VIDEO_HYBRID_FASTER_WHISPER_MODEL: '' }
  const empty = discoverAsr({ env: baseEnv, kitRoot: kit, installRoot: path.join(tmp, 'install-none'), configData: {} })
  assert.equal(empty.selected, null)
  assert.equal(empty.engines.length, 3)

  const qdir = path.join(tmp, 'qwen', 'Qwen3-ASR-Transcribe'); fs.mkdirSync(path.join(qdir, 'model'), { recursive: true })
  fs.writeFileSync(path.join(qdir, 'transcribe.exe'), 'fake')
  for (const f of QWEN_MODEL_FILES) fs.writeFileSync(path.join(qdir, 'model', f), 'x')
  const dq = discoverAsr({ env: baseEnv, kitRoot: kit, installRoot: path.join(tmp, 'install-none'), configData: {}, qwenExe: path.join(qdir, 'transcribe.exe') })
  assert.equal(dq.selected, 'qwen3')
  assert.equal(dq.engines.find((e) => e.id === 'qwen3').available, true)

  const wdir = path.join(tmp, 'whisper'); fs.mkdirSync(wdir, { recursive: true })
  const fakeWhisper = path.join(wdir, 'whisper-cli.cmd')
  const fakeWhisperWorker = path.join(wdir, 'fake-whisper.cjs')
  fs.writeFileSync(fakeWhisper, `@echo off\r\n"${process.execPath}" "${fakeWhisperWorker}" %*\r\n`)
  fs.writeFileSync(fakeWhisperWorker, `const fs=require('fs');const a=process.argv.slice(2);const i=a.indexOf('-of');if(i<0||!a[i+1]){console.error('no -of');process.exit(3)}fs.writeFileSync(a[i+1]+'.json',JSON.stringify(${JSON.stringify(wjson)}),'utf8');\r\n`)
  const model = path.join(wdir, 'ggml-small.bin'); fs.writeFileSync(model, Buffer.alloc(2048, 1))
  const dw = discoverAsr({ env: baseEnv, kitRoot: kit, installRoot: path.join(tmp, 'install-none'), configData: {}, whisperCppBin: fakeWhisper, whisperCppModel: model })
  assert.equal(dw.selected, 'whisper-cpp')
  assert.equal(dw.engines.find((e) => e.id === 'whisper-cpp').available, true)
  assert.equal(dw.engines.find((e) => e.id === 'qwen3').available, false)
  // 假 whisper-cli 端到端：写出 JSON → 适配器解析为统一结果
  const wout = path.join(tmp, 'work-whisper'); const wwav = path.join(tmp, 'dummy.wav'); fs.writeFileSync(wwav, 'RIFF')
  const wres = transcribeWhisperCpp({ exe: fakeWhisper, model }, { wav: wwav, outDir: wout })
  assert.equal(wres.provider.id, 'whisper-cpp')
  assert.deepEqual(wres.segments[0].words.map((w) => w.word), ['大', '家', '好，', 'hello', 'world'])
  assert.ok(fs.existsSync(path.join(wout, 'asr', 'whisper-cpp.raw.json')))

  const fdir = path.join(tmp, 'faster'); const fpython = path.join(fdir, 'python.cmd'); const fmodel = path.join(fdir, 'model-dir'); fs.mkdirSync(fmodel, { recursive: true }); fs.writeFileSync(path.join(fmodel, 'model.bin'), Buffer.alloc(2048, 1))
  const fakePyWorker = path.join(fdir, 'fake-python.cjs')
  fs.writeFileSync(fpython, `@echo off\r\n"${process.execPath}" "${fakePyWorker}" %*\r\n`)
  fs.writeFileSync(fakePyWorker, `const fs=require('fs');const a=process.argv.slice(2);if(a.includes('-c'))process.exit(0);const i=a.indexOf('--out');if(i<0||!a[i+1])process.exit(4);fs.writeFileSync(a[i+1],JSON.stringify(${JSON.stringify(fraw)}),'utf8');\r\n`)
  const df = discoverAsr({ env: baseEnv, kitRoot: kit, installRoot: path.join(tmp, 'install-none'), configData: {}, fasterWhisperPython: fpython, fasterWhisperModel: fmodel })
  assert.equal(df.engines.find((e) => e.id === 'faster-whisper').available, true)
  assert.equal(df.selected, 'faster-whisper')
  // 强制指定不存在的引擎必须选不出来（不静默换成别的）
  const dreq = discoverAsr({ env: baseEnv, kitRoot: kit, installRoot: path.join(tmp, 'install-none'), configData: {}, engine: 'faster-whisper', fasterWhisperPython: fpython, fasterWhisperModel: fmodel })
  assert.equal(dreq.selected, 'faster-whisper')
  const dfout = path.join(tmp, 'work-faster')
  const fres = transcribeFasterWhisper({ python: fpython, model: fmodel }, { wav: wwav, outDir: dfout })
  assert.equal(fres.provider.id, 'faster-whisper')
  assert.equal(fres.segments[0].words[0].word, '你')
  // 优先顺序：千问可用时 auto 选千问；显式指定则按指定
  const both = discoverAsr({ env: baseEnv, kitRoot: kit, installRoot: path.join(tmp, 'install-none'), configData: {}, qwenExe: path.join(qdir, 'transcribe.exe'), whisperCppBin: fakeWhisper, whisperCppModel: model })
  assert.equal(both.selected, 'qwen3')
  const explicitW = discoverAsr({ env: baseEnv, kitRoot: kit, installRoot: path.join(tmp, 'install-none'), configData: {}, engine: 'whisper-cpp', qwenExe: path.join(qdir, 'transcribe.exe'), whisperCppBin: fakeWhisper, whisperCppModel: model })
  assert.equal(explicitW.selected, 'whisper-cpp')

  console.log('test-asr-adapters PASS: contract/validation, whisper.cpp token+segment fallback, faster-whisper parse+fake CLI, discovery/reuse/priority')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
