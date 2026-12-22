#!/usr/bin/env node
/**
 * runtime-config.mjs —— 所有视频工具的路径/硬件配置入口
 *
 * [INPUT]  环境变量优先；其次本套件根目录 config.json；最后用套件内 deps/ 与 ~/Videos/video-hybrid。
 * [OUTPUT] 导出 FFMPEG / FFPROBE / QWEN_* / ARCHIVE_ROOT / OUTPUT_DIR / SOURCE_ARCHIVE_DIR / KIT_ROOT。
 * [POS]    可移植层：安装器写 config.json，脚本不再写死某台电脑的盘符。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const KIT_ROOT = path.resolve(HERE, '..', '..')
const CONFIG_CANDIDATES = [
  process.env.VIDEO_HYBRID_CONFIG,
  path.join(KIT_ROOT, 'config.json'),
  path.join(os.homedir(), '.video-hybrid', 'config.json'),
].filter(Boolean)
let cfg = {}
for (const p of CONFIG_CANDIDATES) {
  try { cfg = JSON.parse(fs.readFileSync(p, 'utf8')); break } catch {}
}

const depsFfmpeg = path.join(KIT_ROOT, 'deps', 'ffmpeg', 'bin', 'ffmpeg.exe')
const depsFfprobe = path.join(KIT_ROOT, 'deps', 'ffmpeg', 'bin', 'ffprobe.exe')
const pick = (envName, cfgValue, fallback) => process.env[envName] || cfgValue || fallback

export const FFMPEG = pick('DSH_FFMPEG_PATH', cfg.ffmpegPath, fs.existsSync(depsFfmpeg) ? depsFfmpeg : 'ffmpeg')
export const FFPROBE = pick('DSH_FFPROBE_PATH', cfg.ffprobePath, fs.existsSync(depsFfprobe) ? depsFfprobe : 'ffprobe')

/** 千问预编译运行时目录：<qwenRoot>/Qwen3-ASR-Transcribe/transcribe.exe；模型默认同目录 model/ */
export const QWEN_ROOT = pick('VIDEO_HYBRID_QWEN_ROOT', cfg.qwenRoot, path.join(KIT_ROOT, 'deps', 'qwen'))
export const QWEN_EXE = pick('VIDEO_HYBRID_QWEN_EXE', cfg.qwenExe, path.join(QWEN_ROOT, 'Qwen3-ASR-Transcribe', 'transcribe.exe'))
export const QWEN_MODEL_DIR = pick('VOICE_QWEN_MODEL_DIR', cfg.qwenModelDir, path.join(path.dirname(QWEN_EXE), 'model'))
/** auto=先试显卡、失败自动退回 CPU；cpu=强制 CPU；gpu=强制显卡 */
export const QWEN_DEVICE = String(pick('VIDEO_HYBRID_QWEN_DEVICE', cfg.qwenDevice, 'auto')).toLowerCase()

/** 本地听写引擎：auto=按 qwen3→whisper-cpp→faster-whisper 选第一个可用；也可显式指定。 */
export const ASR_ENGINE = String(pick('VIDEO_HYBRID_ASR_ENGINE', cfg.asrEngine, 'auto')).toLowerCase()
export const WHISPER_CPP_BIN = pick('VIDEO_HYBRID_WHISPER_CPP_BIN', cfg.whisperCppBin, '')
export const WHISPER_CPP_MODEL = pick('VIDEO_HYBRID_WHISPER_CPP_MODEL', cfg.whisperCppModel, '')
export const FASTER_WHISPER_PYTHON = pick('VIDEO_HYBRID_FASTER_WHISPER_PYTHON', cfg.fasterWhisperPython, '')
export const FASTER_WHISPER_MODEL = pick('VIDEO_HYBRID_FASTER_WHISPER_MODEL', cfg.fasterWhisperModel, '')
export const FASTER_WHISPER_DEVICE = String(pick('VIDEO_HYBRID_FASTER_WHISPER_DEVICE', cfg.fasterWhisperDevice, 'auto')).toLowerCase()

/** 归档根：默认用户视频目录；安装器可写 config.archiveRoot，兼容旧的 DSH_VIDEO_* 环境变量 */
export const ARCHIVE_ROOT = pick('DSH_VIDEO_ARCHIVE_ROOT', cfg.archiveRoot, path.join(os.homedir(), 'Videos', 'video-hybrid'))
export const OUTPUT_DIR = pick('DSH_VIDEO_OUTPUT_DIR', cfg.outputDir, path.join(ARCHIVE_ROOT, '成品'))
export const SOURCE_ARCHIVE_DIR = pick('DSH_VIDEO_SOURCE_ARCHIVE_DIR', cfg.sourceArchiveDir, path.join(ARCHIVE_ROOT, '视频原素材'))
