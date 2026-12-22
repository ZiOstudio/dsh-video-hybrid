#!/usr/bin/env node
/**
 * chatcut-bridge.mjs —— 本地流水线与 ChatCut 免费层之间的三座桥（只用免费功能、0 ChatCut 积分）
 *
 * [INPUT]  build  --work <工作目录> [--input <源视频>] [--name <项目名>] [--srt <字幕.srt>] [--new]
 *          finish --work <工作目录> [--out <手动导出的 mp4>] [--resolution 480p|720p|1080p] [--title <片名>]（默认 1080p；4K/native 等超出免费档的值硬拦截；落盘后自动跑 hybrid verify，未过退出非零；--out 记为 manual-out，须 verify --allow-manual-export 才通过）
 *          dual   --main <屏录原片> --phone <手机原片> [--work <目录>] [--name <项目名>] [--voice main|phone] [--window 0.25] [--margin 0.04] [--export] [--resolution 480p|720p|1080p]
 *          doctor
 * [OUTPUT] build : ChatCut 本地项目 + 工作目录 chatcut-build.json（projectId/timelineId/clips/captions）
 *          finish: final-vN.mp4 + 交付说明.md + 归档到成品目录（<归档根>\成品\<片名>\<片名>-vN.mp4 与 <片名>-vN-交付说明.md）+ state.json + chatcut-result.json（不生成审阅页）
 *          dual  : ChatCut 本地项目 + 两轨自动同步/小窗版式 + chatcut-dual.json（加 --export 出 双机位合成母版.mp4）
 * [POS]    bridge 1/2/3 的唯一入口；底层用 chatcut-mcp.mjs 走 ChatCut Desktop 本地 MCP；
 *           依赖 hybrid.mjs / jianqi.mjs 的产物（cuts.json、subs-draft.srt、project.json），不替代它们
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 *
 * 红线：不调用内置 ChatCut Agent、不发起 AI 生成、不点云导出、不开 4K、不碰透明 ProRes。本地导出默认且只放行 <=1080p（480p/720p/1080p）。只调：
 *   项目/资产（create_project,push_asset,browse_assets,read_project）、
 *   时间线（edit_item,manage_timelines,edit_track）、字幕（edit_captions,read_captions）、
 *   多机位分析（analyze_multicam_sync）、本地导出（export,track_progress）、只读账单（read_billing）。
 */
import { FFMPEG, FFPROBE, ARCHIVE_ROOT, OUTPUT_DIR } from './runtime-config.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createChatCut, extractJson } from './chatcut-mcp.mjs'
import { inspectChatCut, compatEvidence } from './chatcut-compat.mjs'
import { readAllCaptions } from './chatcut-paginate.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
let ccCompat = null
const SUPPORTED_FPS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 119.88, 120, 200, 240]

const argv = process.argv.slice(2)
const cmd = argv[0]
const arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d }
const flag = (k) => argv.includes(`--${k}`)
const log = (...a) => console.error(...a)
function die(msg) { console.error('✗ ' + msg); process.exit(1) }
const FREE_EXPORT_RESOLUTIONS = ['480p', '720p', '1080p']
/** 硬锁：默认且只允许免费档本地上限以内的分辨率；4K/native/未知值直接拒绝，不调用 ChatCut */
function freeExportResolution(raw) {
  const value = String(raw ?? '1080p').trim().toLowerCase()
  if (!FREE_EXPORT_RESOLUTIONS.includes(value)) {
    die(`--resolution 只接受 ${FREE_EXPORT_RESOLUTIONS.join(' / ')}（默认 1080p，免费档本地上限 1080p）；收到 "${raw}"，已拦截，未调用 ChatCut 导出`)
  }
  return value
}
function readJson(file, d = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return d } }
function writeJson(file, obj) { fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8') }
function assertFile(file, what) { if (!file || !fs.existsSync(file)) die(`${what}不存在：${file}`) }

function run(bin, args, opts = {}) {
  const r = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, ...opts })
  if (r.status !== 0) throw new Error(`${path.basename(bin)} 失败(${r.status})：${(r.stderr || r.stdout || '').slice(-1200)}`)
  return r.stdout || ''
}
function ffprobe(file) {
  const j = JSON.parse(run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]))
  const v = (j.streams || []).find((s) => s.codec_type === 'video')
  const a = (j.streams || []).find((s) => s.codec_type === 'audio')
  const raw = v?.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v?.r_frame_rate
  const fps = raw && raw.includes('/') ? Number(raw.split('/')[0]) / Number(raw.split('/')[1]) : Number(raw || 0)
  return {
    duration: Number(j.format?.duration || 0), width: Number(v?.width || 0), height: Number(v?.height || 0),
    fps: Math.round(fps * 1000) / 1000, hasVideo: Boolean(v), hasAudio: Boolean(a), codec: v?.codec_name,
  }
}
function nearestFps(fps) {
  return SUPPORTED_FPS.reduce((best, x) => Math.abs(x - fps) < Math.abs(best - fps) ? x : best, 30)
}
const jdata = (r) => extractJson(r)

async function toolOrThrow(cc, name, args, timeout) {
  return jdata(await cc.call(name, args, timeout))
}

async function billingCredits(cc) {
  try { const b = jdata(await cc.call('read_billing', {})); return { credits: b.availableCredits, membership: b.membership ?? null } } catch { return null }
}

/** 等 ChatCut 本地导出完成，返回 done 条目 */
async function waitForExport(cc, projectId, taskId, label = 'ChatCut 本地导出') {
  log(`${label}中（task ${taskId}）…`)
  let entry = null
  for (let i = 0; i < 60; i++) {
    const tp = await toolOrThrow(cc, 'track_progress', { projectId, target: 'export', action: 'wait', exportTaskIds: [taskId] }, 90000)
    const e = (tp.entries || []).find((x) => x.id === taskId) || (tp.entries || [])[0]
    if (e) entry = e
    if (tp.terminal || e?.terminal || e?.status === 'done' || e?.status === 'failed' || e?.status === 'error') break
  }
  if (!entry || entry.status !== 'done' || entry.ok === false || entry.error) {
    throw new Error('ChatCut 导出未成功：' + JSON.stringify(entry || {}).slice(0, 600))
  }
  const file = path.resolve(entry.outputPath || entry.file)
  if (!fs.existsSync(file)) throw new Error('导出报告完成但文件不在：' + file)
  log(`${label}完成：${file}（${entry.outputSizeInBytes || fs.statSync(file).size} 字节）`)
  return { ...entry, outputPath: file }
}

// ---------------- 桥 1：build ----------------
async function doBuild(cc) {
  const work = path.resolve(arg('work') || '.')
  const buildFile = path.join(work, 'chatcut-build.json')
  if (fs.existsSync(buildFile) && !flag('new')) {
    const old = readJson(buildFile)
    console.log(JSON.stringify({ ok: true, note: '已有桥接项目，未重建；要重建加 --new', ...old }, null, 2))
    return
  }
  const cutsFile = path.resolve(arg('cuts', path.join(work, 'cuts.json')))
  assertFile(cutsFile, 'cuts.json（先本地听写/精剪）')
  const cuts = readJson(cutsFile)
  if (!Array.isArray(cuts?.ranges) || !cuts.ranges.length) die('cuts.json 里没有 ranges')
  const proj = readJson(path.join(work, 'project.json'), {}) || {}
  let input = arg('input')
  if (!input) {
    const ci = cuts.input || cuts.source
    if (ci) {
      for (const cand of [ci, path.resolve(path.dirname(cutsFile), ci), path.resolve(work, ci)]) {
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) { input = cand; break }
      }
    }
  }
  if (!input) input = path.join(work, path.basename(cuts.input || ''))
  assertFile(input, '源视频（请用 --input 指定）')
  const probe = ffprobe(input)
  if (!probe.hasVideo) die('源文件没有视频流：' + input)
  const fps = proj.timeline?.fps ? nearestFps(Number(proj.timeline.fps)) : nearestFps(probe.fps)
  const width = probe.width, height = probe.height
  const title = arg('title', proj.title || path.basename(input, path.extname(input)))
  const projectName = arg('name', `${title} · ChatCut主台`)

  const before = await billingCredits(cc)
  const created = await toolOrThrow(cc, 'create_project', {
    name: projectName,
    description: `video-hybrid 桥 1 生成 · work=${work}`,
    compositionWidth: width, compositionHeight: height, fps, openWindow: false,
  })
  const projectId = created.projectId
  const timelineId = created.timelineId
  if (!projectId || !timelineId) throw new Error('create_project 没返回 projectId/timelineId：' + JSON.stringify(created).slice(0, 500))
  try {
    await toolOrThrow(cc, 'manage_timelines', { projectId, action: 'update', timelineId, name: '主时间线 · ChatCut' })
  } catch (e) { log('（重命名时间线失败，忽略）' + e.message) }

  // 导入原片：不触发云端转录（听写已经由本地 jianqi 完成）
  const pushed = await toolOrThrow(cc, 'push_asset', { projectId, filePath: path.resolve(input), skipTranscription: true }, 180000)
  const pa = (pushed?.results || [])[0]
  if (!pa?.success || !pa.assetId) throw new Error('push_asset 失败：' + JSON.stringify(pushed).slice(0, 700))
  const assetId = pa.assetId
  try { await toolOrThrow(cc, 'manage_timelines', { projectId, action: 'switch', timelineId }) } catch {}

  // 按 cuts.json 的保留区间切 Clip：每段从原片 sourceIn 起取 durationFrames，在时间线上首尾相接
  const adds = []
  let startFrame = 0
  let totalSec = 0
  const clips = []
  for (const r of cuts.ranges) {
    const s = Math.max(0, Number(r.start)), e = Math.min(probe.duration || e, Number(r.end))
    if (!(e > s)) continue
    const durFrames = Math.max(1, Math.round((e - s) * fps))
    adds.push({ type: 'video', assetId, trackId: 'V1', startFrame, durationFrames: durFrames, sourceIn: Math.round(s * 1e6) })
    clips.push({ index: clips.length + 1, sourceStart: s, sourceEnd: e, startFrame, durationFrames: durFrames })
    startFrame += durFrames
    totalSec = startFrame / fps
  }
  if (!adds.length) throw new Error('cuts.ranges 过滤后为空')
  for (let i = 0; i < adds.length; i += 20) {
    await toolOrThrow(cc, 'edit_item', { projectId, timelineId, adds: adds.slice(i, i + 20) }, 180000)
  }

  // 字幕：直接把本地校好的 subs-draft.srt 按时间码导入（不花转录额度、不改文字）；旧 subs-fixed.srt 仅作兼容回退
  const srtDefault = fs.existsSync(path.join(work, 'subs-draft.srt')) ? 'subs-draft.srt'
    : (fs.existsSync(path.join(work, 'subs-fixed.srt')) ? 'subs-fixed.srt' : 'subs-draft.srt')
  const srtArg = arg('srt', srtDefault)
  const srtFile = path.resolve(work, srtArg)
  let capInfo = null
  const cues = fs.existsSync(srtFile) ? (fs.readFileSync(srtFile, 'utf8').replace(/\r/g, '').match(/-->\s*/g) || []).length : 0
  if (!flag('no-captions') && cues > 0) {
    const imp = await toolOrThrow(cc, 'edit_captions', {
      projectId, timelineId, action: 'import_subtitles', subtitleContent: '@' + srtFile,
      json: JSON.stringify({ format: 'srt' }),
    })
    const rc = await readAllCaptions(cc, { projectId, timelineId })
    capInfo = {
      srt: srtFile, imported: imp.cardCount ?? cues, cardCount: rc.cards.length,
      captionsItemId: imp.captionsItemId || rc.captionsItemId, trackIds: imp.trackIds || [],
      revision: rc.revision || imp.revision, readPages: rc.pages,
    }
    if (capInfo.cardCount !== cues || (rc.total && rc.total !== capInfo.cardCount)) log(`⚠ 字幕条数不一致：SRT ${cues} 条，ChatCut 读回 ${capInfo.cardCount} 条`)
  }

  // 读回核对
  const rp = await toolOrThrow(cc, 'read_project', { projectId })
  const at = rp?.activeTimeline || rp?.timelines?.find?.((t) => t.active) || {}
  const after = await billingCredits(cc)
  const info = {
    ok: true, bridge: 1, projectId, timelineId, projectName, source: path.resolve(input),
    fps, width, height, clips: clips.length, totalFrames: startFrame, totalSeconds: totalSec,
    captions: capInfo, captionCount: capInfo?.cardCount || 0,
    timelineDurationFramesReadback: at.durationFrames ?? null,
    creditsBefore: before?.credits ?? null, creditsAfter: after?.credits ?? null,
    chatcut: compatEvidence(ccCompat),
    createdAt: new Date().toISOString(), work,
  }
  info.work = work
  writeJson(buildFile, info)
  if (info.creditsBefore != null && info.creditsAfter != null && info.creditsBefore !== info.creditsAfter) {
    log(`⚠ ChatCut 积分变了：${info.creditsBefore} → ${info.creditsAfter}`)
  }
  console.log(JSON.stringify(info, null, 2))
}

// ---------------- 桥 2：finish（ChatCut 导出 → 交给 hybrid adopt 同一条收尾链）----------------
async function doFinish(cc) {
  const work = path.resolve(arg('work') || '.')
  const build = readJson(path.join(work, 'chatcut-build.json'))
  if (!build?.projectId) die('没有 chatcut-build.json，先跑 build')
  const projectId = build.projectId, timelineId = build.timelineId
  const proj = readJson(path.join(work, 'project.json'), {}) || {}
  const stateFile = path.join(work, 'state.json')
  const state = readJson(stateFile, { version: 0, history: [] }) || { version: 0, history: [] }
  const nextVersion = (Number(state.version) || 0) + 1
  const title = arg('title', proj.title || build.projectName?.replace(/ · ChatCut主台$/, '') || path.basename(work))
  const before = await billingCredits(cc)

  let exportTaskId = null
  const manualOut = Boolean(arg('out'))
  const exportSource = manualOut ? 'manual-out' : 'chatcut-local-export'
  let exported = manualOut ? path.resolve(arg('out')) : null
  if (exported) {
    assertFile(exported, '--out 指定的文件')
  } else {
    // 用户规则：默认 ChatCut Desktop 本地导出 1080p；--resolution 只可降档到 480p/720p/1080p，硬锁拒绝 4K/native
    const res = freeExportResolution(arg('resolution', '1080p'))
    const target = path.join(work, `chatcut-export-v${nextVersion}.mp4`)
    if (fs.existsSync(target)) fs.rmSync(target, { force: true })
    const ex = await toolOrThrow(cc, 'export', {
      projectId, timelineId, format: 'video', codec: 'h264',
      resolution: res, outputPath: target,
    }, 60000)
    exportTaskId = ex?.taskId || ex?.exportTaskId
    if (!exportTaskId) throw new Error('export 没返回 taskId：' + JSON.stringify(ex).slice(0, 500))
    const done = await waitForExport(cc, projectId, exportTaskId, `ChatCut 本地导出（${res}）`)
    exported = done.outputPath
  }

  // 收尾不重写：直接调 hybrid.mjs adopt，复用同一条收尾（final-vN + state + 交付说明 + 归档；审阅页已取消）
  const adoptArgs = [path.join(HERE, 'hybrid.mjs'), 'adopt', '--work', work, '--video', exported, '--title', title]
  if (build.source && fs.existsSync(build.source)) adoptArgs.push('--input', build.source)
  const adoptOut = run(process.execPath, adoptArgs, { cwd: work })
  const st = readJson(stateFile) || state
  const version = Number(st.version) || nextVersion
  const finalPath = path.join(work, `final-v${version}.mp4`)
  const lastHistory = (st.history || [])[st.history.length - 1] || {}
  const deliveredPath = lastHistory.delivered || null
  const deliveredMd = deliveredPath ? path.join(path.dirname(deliveredPath), `${title}-v${version}-交付说明.md`) : null
  const deliveredMdPath = deliveredMd && fs.existsSync(deliveredMd) ? deliveredMd : null
  const deliveryMd = path.join(work, '交付说明.md')
  const after = await billingCredits(cc)
  const spec = ffprobe(finalPath)
  const bytes = fs.statSync(finalPath).size
  let pendingHasThis = false
  try {
    const pend = JSON.parse(fs.readFileSync(path.join(work, '归档待同步.json'), 'utf8'))
    pendingHasThis = Array.isArray(pend) && pend.some((x) => x.title === title && Number(x.version) === version)
  } catch {}
  const archiveStatus = deliveredPath ? 'archived' : (pendingHasThis ? 'pending' : 'missing')
  const summary = {
    ok: true, bridge: 2, version, finalPath, deliveredPath, deliveredMdPath, outputDir: process.env.DSH_VIDEO_OUTPUT_DIR || OUTPUT_DIR, exported: path.resolve(exported),
    deliveryMd: fs.existsSync(deliveryMd) ? deliveryMd : null,
    bytes, spec, projectId, timelineId, exportSource, exportTaskId, archiveStatus,
    creditsBefore: before?.credits ?? null, creditsAfter: after?.credits ?? null,
    chatcut: compatEvidence(ccCompat),
    adoptLog: adoptOut.trim().split(/\r?\n/).slice(-8),
    next: {
      archive: deliveredPath ? `成品与交付说明已归档到 ${path.dirname(deliveredPath)}` : `移动硬盘没接？成片与交付说明已暂存在工作目录（${path.join(work, '归档待同步.json')}）；插上后跑 node hybrid.mjs sync-output --work "${work}"`,
      revise: `看导出的成片，发现问题就在 ChatCut 里改字幕/切点/样式/小窗/音乐，改完重跑 node chatcut-bridge.mjs finish --work "${work}" 导出下一版（vN 递增）`,
    },
  }
  const resultFile = path.join(work, 'chatcut-result.json')
  writeJson(resultFile, summary)
  if (summary.creditsBefore != null && summary.creditsAfter != null && summary.creditsBefore !== summary.creditsAfter) log(`⚠ ChatCut 积分变了：${before?.credits} → ${after?.credits}`)
  // O3：finish 落盘后自动跑只读 verify；未过非零退出。手动 --out 不自动放行，需显式 verify --allow-manual-export
  const vr = spawnSync(process.execPath, [path.join(HERE, 'hybrid.mjs'), 'verify', '--work', work], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  let vrj = null
  try { vrj = JSON.parse(vr.stdout || '') } catch {}
  const verified = vr.status === 0 && vrj?.ok === true
  summary.verified = verified
  summary.verify = vrj
    ? { ok: vrj.ok, route: vrj.route, fallback: vrj.fallback, exportSource: vrj.exportSource, version: vrj.version, archiveStatus: vrj.archiveStatus, spec: vrj.spec, warnings: vrj.warnings, errors: vrj.errors }
    : { ok: false, errors: [(vr.stderr || vr.stdout || 'verify 无输出').trim().slice(-500)] }
  writeJson(resultFile, summary)
  if (!verified) {
    log(`⚠ 交付门禁 verify 未通过：${(summary.verify.errors || []).join('；')}`)
    process.exitCode = 1
  }
  console.log(JSON.stringify(summary, null, 2))
}
// ---------------- 桥 3：dual（双机位：ChatCut 自动同步偏移 → 自动装配两轨 + 右下小窗 → 本地导出母版）----------------
async function doDual(cc) {
  const mainFile = path.resolve(arg('main') || '')
  const phoneFile = path.resolve(arg('phone') || '')
  assertFile(mainFile, '屏录 --main')
  assertFile(phoneFile, '手机 --phone')
  const work = path.resolve(arg('work') || path.dirname(mainFile))
  fs.mkdirSync(work, { recursive: true })
  const pm = ffprobe(mainFile)
  const pp = ffprobe(phoneFile)
  if (!pm.hasVideo || !pp.hasVideo) die('两路都必须带视频流')
  if (!pm.hasAudio || !pp.hasAudio) log('⚠ 有一路没有音频，自动对齐可能失败（需要两路都录到拍手/人声）')
  const fps = nearestFps(pm.fps)
  const W = pm.width, H = pm.height
  const voice = arg('voice', 'main') === 'phone' ? 'phone' : 'main'
  const winRatio = Number(arg('window', 0.25))
  const marginRatio = Number(arg('margin', 0.04))
  if (!(winRatio > 0.05 && winRatio <= 0.6)) die('--window 必须在 (0.05, 0.6] 之间')
  const title = arg('title', arg('name', path.basename(mainFile, path.extname(mainFile))))
  const before = await billingCredits(cc)
  const created = await toolOrThrow(cc, 'create_project', {
    name: arg('name', `${title} · 双机位`), description: 'video-hybrid 桥 3 生成 · ChatCut 免费层同步合成', compositionWidth: W, compositionHeight: H, fps, openWindow: false,
  })
  const projectId = created.projectId, timelineId = created.timelineId
  if (!projectId || !timelineId) throw new Error('create_project 失败：' + JSON.stringify(created).slice(0, 400))
  try { await toolOrThrow(cc, 'manage_timelines', { projectId, action: 'update', timelineId, name: '母版 · 屏录 + 人像小窗' }) } catch {}
  try { await toolOrThrow(cc, 'manage_timelines', { projectId, action: 'switch', timelineId }) } catch {}
  const pushedMain = await toolOrThrow(cc, 'push_asset', { projectId, filePath: mainFile, skipTranscription: true }, 180000)
  const pushedPhone = await toolOrThrow(cc, 'push_asset', { projectId, filePath: phoneFile, skipTranscription: true }, 180000)
  const mainA = (pushedMain.results || [])[0]?.assetId, phoneA = (pushedPhone.results || [])[0]?.assetId
  if (!mainA || !phoneA) throw new Error('素材导入失败：' + JSON.stringify({ pushedMain, pushedPhone }).slice(0, 600))

  // 1) 自动同步：只读，返回各源相对参考的 offsetSeconds（源时间 t 落在参考时间 t - offset）
  const sync = await toolOrThrow(cc, 'analyze_multicam_sync', { projectId, assetIds: [mainA, phoneA] }, 180000)
  const al = (id) => (sync.alignments || []).find((a) => a.assetId === id) || (sync.alignments || []).find((a) => String(a.assetId).startsWith(id.slice(0, 8)))
  const aMain = al(mainA), aPhone = al(phoneA)
  const okStatus = (a) => a && ['reference', 'aligned'].includes(a.status) && Number.isFinite(Number(a.offsetSeconds))
  if (sync.status === 'drift' || !okStatus(aMain) || !okStatus(aPhone)) {
    throw new Error(`ChatCut 无法确认两路时钟（main=${aMain?.status} / phone=${aPhone?.status} / sync=${sync.status || 'ok'}）。请走剪映兜底：击掌对齐两条音轨。`)
  }
  const offMain = Number(aMain.offsetSeconds), offPhone = Number(aPhone.offsetSeconds)
  // 以屏录 t=0 为时间线零点：phone 应落在 (offMain - offPhone) 秒处
  let phoneStart = Math.round((offMain - offPhone) * fps)
  let mainStart = 0
  if (phoneStart < 0) { mainStart = -phoneStart; phoneStart = 0 }
  const mainDur = Math.round(pm.duration * fps)
  const phoneDur = Math.round(pp.duration * fps)

  // 2) 轨道：V1 已有；加 V2 人像小窗轨
  const tracksBefore = await toolOrThrow(cc, 'edit_track', { projectId, timelineId, action: 'list' })
  const vTracksBefore = (tracksBefore.tracks || []).filter((t) => t.type === 'video')
  const v1 = vTracksBefore[0]?.id
  if (!v1) throw new Error('项目里没有视频轨：' + JSON.stringify(tracksBefore).slice(0, 300))
  try { await toolOrThrow(cc, 'edit_track', { projectId, timelineId, action: 'create', type: 'video', name: '人像小窗' }) } catch (e) { log('⚠ 创建 V2 轨失败（可能名已存在）: ' + e.message) }
  const tracksAfter = await toolOrThrow(cc, 'edit_track', { projectId, timelineId, action: 'list' })
  const vTracks = (tracksAfter.tracks || []).filter((t) => t.type === 'video')
  const v2 = vTracks.find((t) => t.name === '人像小窗')?.id || vTracks.find((t) => t.id !== v1)?.id
  if (!v2) throw new Error('没有可用的第二条视频轨：' + JSON.stringify(tracksAfter).slice(0, 400))

  // 3) 摆位：V1 屏录铺满；V2 手机原片缩成右下角圆角小窗（约画面高 1/4、右下留 4%）
  const mainAdd = await toolOrThrow(cc, 'edit_item', { projectId, timelineId, adds: [{ type: 'video', assetId: mainA, trackId: v1, startFrame: mainStart, durationFrames: mainDur, sourceIn: 0 }] }, 120000)
  const linkedMain = (mainAdd.adds || [])[0]?.linkedItemIds || []
  const winW = Math.round(H * winRatio)
  const winH = Math.max(2, Math.round(winW * (pp.height / pp.width) / 2) * 2)
  const marginX = Math.round(W * marginRatio), marginY = Math.round(H * marginRatio)
  const left = W - winW - marginX, top = H - winH - marginY
  const radius = Math.round(winW * 0.18)
  const phoneAdd = await toolOrThrow(cc, 'edit_item', { projectId, timelineId, adds: [{ type: 'video', assetId: phoneA, trackId: v2, startFrame: phoneStart, durationFrames: phoneDur, sourceIn: 0, width: winW, height: winH, left, top, borderRadius: radius }] }, 120000)
  const linkedPhone = (phoneAdd.adds || [])[0]?.linkedItemIds || []

  // 4) 只留一路人声：默认留屏录（电脑麦），静音手机那路；--voice phone 则反过来
  const muteIds = voice === 'main' ? linkedPhone : linkedMain
  if (muteIds.length) {
    await toolOrThrow(cc, 'edit_item', { projectId, timelineId, updates: muteIds.map((id) => ({ id, muted: true })) })
  }
  const rp = await toolOrThrow(cc, 'read_project', { projectId })
  const at = rp?.activeTimeline || rp?.timelines?.find?.((t) => t.active) || {}

  // 5) 可选：立刻本地导出母版（≤1080p 免费、0 积分）
  let exported = null, exportTaskId = null, exportResUsed = null
  if (flag('export')) {
    const target = path.join(work, '双机位合成母版.mp4')
    if (fs.existsSync(target)) fs.rmSync(target, { force: true })
    // 用户拍板选 A：dual --export 直接本地导出 1080p 母版（免费版上限 1080p、无水印、0 点；--resolution 只可降档到 480p/720p/1080p，硬锁拒绝 4K/native）
    const exportRes = freeExportResolution(arg('resolution', '1080p'))
    const ex = await toolOrThrow(cc, 'export', { projectId, timelineId, format: 'video', codec: 'h264', resolution: exportRes, outputPath: target }, 60000)
    exportTaskId = ex?.taskId || ex?.exportTaskId
    if (!exportTaskId) throw new Error('export 没返回 taskId：' + JSON.stringify(ex).slice(0, 400))
    const done = await waitForExport(cc, projectId, exportTaskId, 'ChatCut 本地导出双机位母版')
    exported = done.outputPath
    if (path.resolve(exported) !== path.resolve(target)) fs.copyFileSync(exported, target)
    exported = target
    exportResUsed = exportRes
  }
  const after = await billingCredits(cc)
  const info = {
    ok: true, bridge: 3, projectId, timelineId, name: arg('name', `${title} · 双机位`), work,
    main: { file: mainFile, assetId: mainA, width: W, height: H, fps, durationSeconds: pm.duration, startFrame: mainStart },
    phone: { file: phoneFile, assetId: phoneA, width: pp.width, height: pp.height, durationSeconds: pp.duration, startFrame: phoneStart },
    sync: { method: aPhone.method || aMain.method, mainOffsetSeconds: offMain, phoneOffsetSeconds: offPhone, phoneStartSeconds: phoneStart / fps, alignment: sync.alignments },
    layout: { left, top, width: winW, height: winH, borderRadius: radius, windowRatio: winRatio, marginRatio },
    audio: { voice, mutedItems: muteIds },
    timelineDurationFrames: at.durationFrames ?? null, exported, exportTaskId, exportResolution: exportResUsed,
    creditsBefore: before?.credits ?? null, creditsAfter: after?.credits ?? null,
    chatcut: compatEvidence(ccCompat),
    next: exported
      ? `母版当唯一原片走 ChatCut 主台：node "${path.join(HERE, 'jianqi.mjs')}" --input "${exported}" --out "${work}" --dry → 本地改 subs-draft.srt → chatcut-bridge build --work "${work}" --input "${exported}" → ChatCut 包装 → finish`
      : `ChatCut 里检查小窗与口型后本地导出到 "${path.join(work, '双机位合成母版.mp4')}"，再加 --export 或手动导出`,
  }
  writeJson(path.join(work, 'chatcut-dual.json'), info)
  if (info.creditsBefore != null && info.creditsAfter != null && info.creditsBefore !== info.creditsAfter) log(`⚠ ChatCut 积分变了：${before?.credits} → ${after?.credits}`)
  console.log(JSON.stringify(info, null, 2))
}

async function doDoctor(cc) {
  const compat = await inspectChatCut(cc, { probes: true })
  const bill = await billingCredits(cc)
  console.log(JSON.stringify({
    ok: compat.compatible, verdict: compat.verdict, message: compat.message,
    tested: compat.tested, current: compat.current, missing: compat.missingTools,
    probes: compat.probes, tools: compat.current.toolCount, chatcut: bill,
  }, null, 2))
  if (!compat.compatible) process.exitCode = 1
}

// ---------------- main ----------------
if (!['build', 'finish', 'dual', 'doctor'].includes(cmd)) {
  console.error('用法：node chatcut-bridge.mjs <build|finish|dual|doctor> ...（详见文件头）')
  process.exit(2)
}
// 先校验再连 ChatCut：非法分辨率直接退出，不启动 MCP、不调用任何导出
if (cmd === 'finish' || cmd === 'dual') freeExportResolution(arg('resolution', '1080p'))
const cc = await createChatCut({ clientName: 'dsh-video-hybrid-bridge' })
try {
  if (cmd === 'doctor') await doDoctor(cc)
  else {
    // 任何写入/导出前先只读体检：ChatCut 更新后工具缺失或返回形状变了就停手，避免做到一半报错或误建项目。
    ccCompat = await inspectChatCut(cc, { probes: true })
    if (!ccCompat.compatible) {
      throw new Error(ccCompat.message + '。没有创建/修改项目，也没有调用导出；请先运行 node chatcut-bridge.mjs doctor 看详情，等兼容清单更新后再跑。')
    }
    if (ccCompat.verdict === 'untested-version') log('⚠ ' + ccCompat.message + '（继续；结果里的 chatcut 块会记录本次版本）')
    if (cmd === 'build') await doBuild(cc)
    else if (cmd === 'finish') await doFinish(cc)
    else if (cmd === 'dual') await doDual(cc)
  }
} catch (e) {
  console.error('✗ ' + e.message)
  process.exitCode = 1
} finally {
  await cc.close()
}
