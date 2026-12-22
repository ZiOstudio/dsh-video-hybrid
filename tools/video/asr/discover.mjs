#!/usr/bin/env node
/**
 * discover.mjs —— 盘点本机已有的本地听写引擎（只读，不下载不修改）
 *
 * [INPUT]  可选：--engine auto|qwen3|whisper-cpp|faster-whisper、--install-root、--config、--qwen-exe、--qwen-model-dir；环境变量/README 约定的 VIDEO_HYBRID_* 路径。
 * [OUTPUT]  JSON/人话：requested、selected、engines[{id,label,available,kind,reason,路径...}]；没有可用引擎时 selected=null。
 * [POS]     installer / check-machine / doctor / asr/index.mjs 共用；也是给用户看“电脑里已经有什么听写能力”的唯一入口。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 *
 * 复用原则：同款完整运行时+模型可直接用；不扫描整个硬盘、不碰/不删已有模型、不自动联网下载模型。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const KIT_ROOT = path.resolve(HERE, '..', '..', '..')
export const ENGINE_IDS = ['qwen3', 'whisper-cpp', 'faster-whisper']
export const QWEN_MODEL_FILES = [
  'qwen3_asr_encoder_frontend.int4.onnx', 'qwen3_asr_encoder_backend.int4.onnx', 'qwen3_asr_llm.q4_k.gguf',
  'qwen3_aligner_encoder_frontend.int4.onnx', 'qwen3_aligner_encoder_backend.int4.onnx', 'qwen3_aligner_llm.q4_k.gguf',
]
const file = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }
const dir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const norm = (p) => { try { return path.resolve(p) } catch { return p } }
const localApp = (env) => env.LOCALAPPDATA || path.join(env.USERPROFILE || os.homedir(), 'AppData', 'Local')
const userHome = (env) => env.USERPROFILE || os.homedir()

export function readConfig(env = process.env, kitRoot = KIT_ROOT, explicitPath = '') {
  const candidates = [
    explicitPath,
    env.VIDEO_HYBRID_CONFIG,
    path.join(kitRoot, 'config.json'),
    path.join(userHome(env), '.video-hybrid', 'config.json'),
  ].filter(Boolean)
  for (const p of candidates) {
    try { return { path: p, data: JSON.parse(fs.readFileSync(p, 'utf8')) } } catch {}
  }
  return { path: explicitPath || null, data: {} }
}

export function findOnPath(names, env = process.env) {
  const pathVar = env.PATH || env.Path || ''
  const exts = [''].concat(String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean).map((e) => e.toLowerCase()))
  for (const d of pathVar.split(path.delimiter).filter(Boolean)) {
    for (const n of names) {
      for (const ext of exts) {
        // Windows PATH 查找不区分大小写：直接试原名；无扩展名时补 PATHEXT
        const cand = path.join(d, ext && !path.extname(n) ? n + ext : n)
        if (file(cand)) return norm(cand)
      }
    }
  }
  return null
}

function inspectQwen({ env, cfg, opts }) {
  const seen = new Set()
  const exePairs = []
  const push = (exe, md) => {
    if (!exe) return
    const e = norm(exe)
    if (seen.has(e)) return
    seen.add(e)
    exePairs.push({ exe: e, modelDir: md ? norm(md) : path.join(path.dirname(e), 'model') })
  }
  const envMd = opts.qwenModelDir || env.VOICE_QWEN_MODEL_DIR
  push(opts.qwenExe || env.VIDEO_HYBRID_QWEN_EXE, envMd)
  if (opts.qwenExe || env.VIDEO_HYBRID_QWEN_EXE) push(opts.qwenExe || env.VIDEO_HYBRID_QWEN_EXE, undefined)
  push(cfg.qwenExe, cfg.qwenModelDir || undefined)
  if (cfg.qwenExe) push(cfg.qwenExe, undefined)
  const roots = [opts.qwenRoot, env.VIDEO_HYBRID_QWEN_ROOT, cfg.qwenRoot, opts.installRoot ? path.join(opts.installRoot, 'deps', 'qwen') : null,
    path.join(KIT_ROOT, 'deps', 'qwen'), path.join(localApp(env), 'video-hybrid', 'deps', 'qwen')].filter(Boolean)
  for (const r of roots) {
    const rr = norm(r)
    push(path.join(rr, 'Qwen3-ASR-Transcribe', 'transcribe.exe'), path.join(rr, 'Qwen3-ASR-Transcribe', 'model'))
    push(path.join(rr, 'transcribe.exe'), path.join(rr, 'model'))
  }
  let firstExe = null
  for (const p of exePairs) {
    if (!file(p.exe)) continue
    if (!firstExe) firstExe = p.exe
    const missing = QWEN_MODEL_FILES.filter((f) => !file(path.join(p.modelDir, f)))
    if (missing.length === 0) {
      const device = String(opts.qwenDevice || env.VIDEO_HYBRID_QWEN_DEVICE || cfg.qwenDevice || 'auto').toLowerCase()
      return { id: 'qwen3', label: 'Qwen3-ASR-1.7B + ForcedAligner-0.6B', available: true, kind: 'local-runtime', exe: p.exe, modelDir: p.modelDir, device, capability: 'word-timestamp + aligner（已验证默认方案）', reason: '', detail: `${p.exe}` }
    }
  }
  return { id: 'qwen3', label: 'Qwen3-ASR-1.7B + ForcedAligner-0.6B', available: false, kind: 'local-runtime', capability: 'word-timestamp + aligner（已验证默认方案）', reason: firstExe ? `找到 transcribe.exe 但模型文件不全：${firstExe}` : '未找到千问运行时/模型（已有同款则复用；仅显式选 qwen3 才下载）' }
}

const WHISPER_BINS = ['whisper-cli.exe', 'whisper-cli', 'whisper-cpp.exe', 'whisper-cpp']
function validWhisperModel(p) {
  if (!file(p)) return false
  if (!/\.(bin|gguf)$/i.test(p)) return false
  try { return fs.statSync(p).size > 1024 } catch { return false }
}
function whisperModelsIn(d, { explicit = false } = {}) {
  const out = []
  if (!d) return out
  if (file(d)) { if (validWhisperModel(d)) out.push(norm(d)); return out }
  if (!dir(d)) return out
  let entries = []
  try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = path.join(d, e.name)
    if (e.isFile() && validWhisperModel(p)) {
      if (explicit || /(ggml|whisper)/i.test(e.name)) out.push(norm(p))
    } else if (e.isDirectory() && /models?|whisper/i.test(e.name)) {
      out.push(...whisperModelsIn(p, { explicit }).slice(0, 8))
    }
  }
  return out
}
function inspectWhisperCpp({ env, cfg, opts }) {
  const explicitBin = opts.whisperCppBin || env.VIDEO_HYBRID_WHISPER_CPP_BIN || cfg.whisperCppBin || ''
  let bin = null
  if (explicitBin) {
    if (dir(explicitBin)) bin = WHISPER_BINS.map((n) => path.join(explicitBin, n)).find(file) || null
    else if (file(explicitBin)) bin = norm(explicitBin)
    if (!bin) return { id: 'whisper-cpp', label: 'whisper.cpp', available: false, kind: 'local-cli', capability: 'word/token 时间戳（需带模型）', reason: `指定了 whisper.cpp 路径但找不到可执行文件：${explicitBin}` }
  } else {
    bin = findOnPath(WHISPER_BINS, env)
  }
  if (!bin) return { id: 'whisper-cpp', label: 'whisper.cpp', available: false, kind: 'local-cli', capability: 'word/token 时间戳（需带模型）', reason: '未在 PATH 找到 whisper-cli / whisper-cpp；可用 VIDEO_HYBRID_WHISPER_CPP_BIN 指定' }
  const explicitModel = opts.whisperCppModel || env.VIDEO_HYBRID_WHISPER_CPP_MODEL || cfg.whisperCppModel || ''
  const modelDirs = []
  if (explicitModel) {
    const hits = whisperModelsIn(explicitModel, { explicit: true })
    if (hits.length) {
      const model = hits.sort((a, b) => { try { return fs.statSync(b).size - fs.statSync(a).size } catch { return 0 } })[0]
      return { id: 'whisper-cpp', label: 'whisper.cpp', available: true, kind: 'local-cli', exe: bin, model, capability: 'word/token 时间戳', reason: '', detail: `${bin} + ${model}` }
    }
    return { id: 'whisper-cpp', label: 'whisper.cpp', available: false, kind: 'local-cli', capability: 'word/token 时间戳', reason: `找到 whisper.cpp 程序但指定模型无效（需 .bin/.gguf）：${explicitModel}` }
  }
  const bd = path.dirname(bin)
  modelDirs.push(path.join(bd, 'models'), bd, path.join(bd, '..', 'models'),
    path.join(KIT_ROOT, 'models', 'whisper-cpp'), path.join(localApp(env), 'video-hybrid', 'models', 'whisper-cpp'),
    path.join(userHome(env), '.cache', 'whisper.cpp', 'models'), path.join(userHome(env), '.cache', 'whisper', 'models'), path.join(userHome(env), '.cache', 'whisper.cpp'))
  if (opts.installRoot) modelDirs.push(path.join(opts.installRoot, 'models', 'whisper-cpp'))
  const models = []
  for (const d of modelDirs.filter(Boolean)) models.push(...whisperModelsIn(d))
  const uniq = [...new Set(models)]
  if (!uniq.length) return { id: 'whisper-cpp', label: 'whisper.cpp', available: false, kind: 'local-cli', capability: 'word/token 时间戳', reason: `找到 whisper.cpp（${bin}）但没有本地 ggml/whisper 模型；可用 VIDEO_HYBRID_WHISPER_CPP_MODEL 指定` }
  const model = uniq.sort((a, b) => { try { return fs.statSync(b).size - fs.statSync(a).size } catch { return 0 } })[0]
  return { id: 'whisper-cpp', label: 'whisper.cpp', available: true, kind: 'local-cli', exe: bin, model, capability: 'word/token 时间戳', reason: '', detail: `${bin} + ${model}` }
}

const PY_NAMES = ['python.exe', 'python', 'python3.exe', 'python3']
function hasFasterWhisper(py, env) {
  try {
    const r = spawnSync(py, ['-c', 'import faster_whisper; print(getattr(faster_whisper, "__version__", "ok"))'], { encoding: 'utf8', timeout: 20000, env, windowsHide: true, maxBuffer: 1024 * 1024, shell: /\.(cmd|bat)$/i.test(py) })
    return r.status === 0
  } catch { return false }
}
function fasterModelDirs(env, installRoot) {
  const h = userHome(env)
  return [
    path.join(KIT_ROOT, 'models', 'faster-whisper'),
    ...(installRoot ? [path.join(installRoot, 'models', 'faster-whisper')] : []),
    path.join(localApp(env), 'video-hybrid', 'models', 'faster-whisper'),
    path.join(h, '.cache', 'faster-whisper'),
    path.join(h, '.cache', 'huggingface', 'hub'),
  ]
}
function findCTranslate2Models(root, { explicit = false, depth = 0 } = {}) {
  if (!root || depth > 3) return []
  if (file(path.join(root, 'model.bin'))) return [norm(root)]
  if (!dir(root)) return []
  const out = []
  let entries = []
  try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    if (!e.isDirectory()) continue
    if (depth === 0 && !explicit && /hub$/i.test(path.basename(root))) {
      // HuggingFace hub：只认名字像 faster-whisper 的缓存目录，避免把别的 Transformers 模型误当 CTranslate2
      if (!/(faster[-_]?whisper|whisper)/i.test(e.name)) continue
      const snaps = path.join(root, e.name, 'snapshots')
      if (!dir(snaps)) continue
      for (const s of fs.readdirSync(snaps, { withFileTypes: true })) if (s.isDirectory()) out.push(...findCTranslate2Models(path.join(snaps, s.name), { explicit: false, depth: 3 }))
    } else out.push(...findCTranslate2Models(path.join(root, e.name), { explicit, depth: depth + 1 }))
  }
  return out
}
function inspectFasterWhisper({ env, cfg, opts }) {
  const explicitPy = opts.fasterWhisperPython || env.VIDEO_HYBRID_FASTER_WHISPER_PYTHON || cfg.fasterWhisperPython || ''
  const py = explicitPy ? (file(explicitPy) ? norm(explicitPy) : findOnPath([explicitPy], env)) : findOnPath(PY_NAMES, env)
  if (!py) return { id: 'faster-whisper', label: 'faster-whisper（Python）', available: false, kind: 'python-package', capability: 'word 时间戳（需已装 faster-whisper + 本地模型）', reason: '未找到 Python；可用 VIDEO_HYBRID_FASTER_WHISPER_PYTHON 指定装有 faster-whisper 的 python.exe' }
  if (!hasFasterWhisper(py, env)) return { id: 'faster-whisper', label: 'faster-whisper（Python）', available: false, kind: 'python-package', capability: 'word 时间戳（需已装 faster-whisper + 本地模型）', reason: `找到 Python（${py}）但没有安装 faster_whisper 包` }
  const explicitModel = opts.fasterWhisperModel || env.VIDEO_HYBRID_FASTER_WHISPER_MODEL || cfg.fasterWhisperModel || ''
  let hits = []
  if (explicitModel) {
    if (dir(explicitModel) || file(explicitModel)) hits = findCTranslate2Models(explicitModel, { explicit: true })
    else {
      // 模型名（如 small / large-v3）只在本地缓存里找，不让运行时偷偷联网下载
      const hub = path.join(userHome(env), '.cache', 'huggingface', 'hub')
      if (dir(hub)) {
        const name = explicitModel.replace(/\//g, '--')
        for (const e of fs.readdirSync(hub, { withFileTypes: true })) {
          if (!e.isDirectory() || !/faster[-_]?whisper/i.test(e.name)) continue
          if (!e.name.toLowerCase().includes(name.toLowerCase()) && !e.name.toLowerCase().includes(path.basename(explicitModel).toLowerCase())) continue
          hits.push(...findCTranslate2Models(path.join(hub, e.name, 'snapshots'), { explicit: true }))
        }
      }
    }
    if (!hits.length) return { id: 'faster-whisper', label: 'faster-whisper（Python）', available: false, kind: 'python-package', capability: 'word 时间戳', reason: `找到 faster_whisper（${py}），但指定模型不是本地 CTranslate2 模型目录（需含 model.bin）：${explicitModel}` }
  } else {
    for (const d of fasterModelDirs(env, opts.installRoot)) hits.push(...findCTranslate2Models(d, { explicit: false }))
  }
  hits = [...new Set(hits)]
  if (!hits.length) return { id: 'faster-whisper', label: 'faster-whisper（Python）', available: false, kind: 'python-package', capability: 'word 时间戳', reason: `找到 faster_whisper（${py}）但未找到本地模型（model.bin）；可用 VIDEO_HYBRID_FASTER_WHISPER_MODEL 指定本地模型目录` }
  const model = hits.sort((a, b) => { try { return fs.statSync(b).size - fs.statSync(a).size } catch { return 0 } })[0]
  const device = String(opts.fasterWhisperDevice || env.VIDEO_HYBRID_FASTER_WHISPER_DEVICE || cfg.fasterWhisperDevice || 'auto').toLowerCase()
  return { id: 'faster-whisper', label: 'faster-whisper（Python）', available: true, kind: 'python-package', python: py, model, device, capability: 'word 时间戳', reason: '', detail: `${py} + ${model}` }
}

export function discoverAsr(opts = {}) {
  const env = opts.env || process.env
  const kitRoot = opts.kitRoot || KIT_ROOT
  const cfgInfo = opts.configData ? { path: opts.configPath || null, data: opts.configData } : readConfig(env, kitRoot, opts.configPath || '')
  const cfg = cfgInfo.data || {}
  const requestedRaw = String(opts.engine || env.VIDEO_HYBRID_ASR_ENGINE || cfg.asrEngine || 'auto').toLowerCase()
  const requested = requestedRaw === 'auto' || ENGINE_IDS.includes(requestedRaw) ? requestedRaw : 'auto'
  const engines = [
    inspectQwen({ env, cfg, opts }),
    inspectWhisperCpp({ env, cfg, opts }),
    inspectFasterWhisper({ env, cfg, opts }),
  ]
  let selected = null
  if (requested === 'auto') selected = engines.find((e) => e.available)?.id || null
  else selected = engines.find((e) => e.id === requested && e.available)?.id || null
  return { schemaVersion: 1, requested, selected, configPath: cfgInfo.path || null, engines }
}

function parseCli(argv) {
  const a = { json: false }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--json') a.json = true
    else if (k === '--engine') a.engine = argv[++i]
    else if (k === '--install-root') a.installRoot = argv[++i]
    else if (k === '--config') a.configPath = argv[++i]
    else if (k === '--qwen-exe') a.qwenExe = argv[++i]
    else if (k === '--qwen-model-dir') a.qwenModelDir = argv[++i]
    else if (k === '--whisper-cpp-bin') a.whisperCppBin = argv[++i]
    else if (k === '--whisper-cpp-model') a.whisperCppModel = argv[++i]
    else if (k === '--faster-whisper-python') a.fasterWhisperPython = argv[++i]
    else if (k === '--faster-whisper-model') a.fasterWhisperModel = argv[++i]
    else if (k === '--help' || k === '-h') a.help = true
    else throw new Error('未知参数：' + k)
  }
  return a
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) {
  try {
    const a = parseCli(process.argv.slice(2))
    if (a.help) { console.log('用法: node discover.mjs [--json] [--engine auto|qwen3|whisper-cpp|faster-whisper] [--install-root <目录>] [--config <config.json>]'); process.exit(0) }
    const r = discoverAsr(a)
    if (a.json) console.log(JSON.stringify(r, null, 2))
    else {
      console.log(`听写引擎选择：请求=${r.requested} 选中=${r.selected || '无'}`)
      for (const e of r.engines) console.log(`${e.available ? '[可用]' : '[缺少]'} ${e.id} — ${e.label}${e.available ? `：${e.detail}` : `：${e.reason}`}`)
    }
    process.exitCode = 0
  } catch (e) { console.error('discover 失败：' + (e.message || e)); process.exitCode = 1 }
}
