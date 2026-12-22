#!/usr/bin/env node
/**
 * anim-insert.mjs —— 混合剪辑的默认增项「讲解动画插片」（用户明确说本条不做才跳过）：把全屏不透明 MG 贴进 ChatCut 主台项目
 *
 * [INPUT]  apply --work <工作目录> [--plan animations.json] [--dry-run] [--keep-captions]
 *          check --work <工作目录> [--render]
 *          help
 *          前置：同目录有 chatcut-build.json（chatcut-bridge build 产物）、subs-draft.srt；需 ChatCut Desktop 运行并登录（apply/check --render）
 *          plan（默认 <工作>/animations.json）；可独立使用，不要求有 chatcut-build.json：
 *          { "version": 1, "hideCaptions": true,
 *            "chatcut": { "projectId": "…", "timelineId": "…", "fps": 29.97, "width": 1088, "height": 1920, "totalFrames": 10279 }, // 可选：无 chatcut-build.json 时由 Agent 用 MCP 读取后填写
 *            "covers": [ { "id": "c1", "label": "等所有条件都齐了",
 *              "html": "animations/c1-ready.html",   // 相对工作目录或其绝对路径；全屏不透明自定义 MG 源
 *              "startFrame": 1645, "durationFrames": 240,
 *              // 或 "startSec": 54.9, "durationSec": 8（由 fps 换算）；startFrame 优先
 *              "assetName": "可选显示名" } ] }
 * [OUTPUT] apply：ChatCut 项目加 V2「讲解动画」轨 + MG 资产/时间线项 + 隐藏重叠字幕卡；写 <工作>/animations-state.json
 *          check：只读核对 -> stdout JSON {ok, projectId,timelineId,covers,visibleOverlaps,frames,errors,...}；不改文件/项目
 * [POS]    视频流水线第 5 步的可选 5b：build 之后、用户第 6 步 ChatCut 包装之前/之中；不新建项目、不导出、不改正式归档；
 *          finish 照常导出全片，hybrid verify 在发现 animations-state.json 时追加动画插片检查
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md / video-hybrid SKILL.md
 *
 * 红线：只调用 ChatCut 本地 MCP；只推 motion-graphic 并放在上层视频轨；不以 AI 生成/云导出/透明 ProRes；
 *      MG 全屏不透明，prompt/颜色/逻辑由调用 Agent 写到自包含 HTML/CSS/JS，本工具不生成内容。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createChatCut, extractJson } from './chatcut-mcp.mjs'
import { readAllCaptions } from './chatcut-paginate.mjs'

const argv = process.argv.slice(2)
const cmd = argv[0] || 'help'
const arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d }
const flag = (k) => argv.includes(`--${k}`)
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } }
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const jd = (r) => extractJson(r)
const nowIso = () => new Date().toISOString()
function outJson(o) { console.log(JSON.stringify(o, null, 2)) }
function die(msg) { console.error('✗ ' + msg); process.exit(1) }
function briefErr(e) { return String(e?.message || e).slice(0, 900) }

function usage() {
  console.log(`anim-insert.mjs —— 「讲解动画插片」默认增项（2026-12-22c 起；用户说本条不做才跳过；ChatCut 免费层，0 点）

用法：
  node anim-insert.mjs apply --work <工作目录> [--plan animations.json] [--dry-run] [--keep-captions]
  node anim-insert.mjs check --work <工作目录> [--render]
  node anim-insert.mjs help

阶段：第 5 步送进 ChatCut 之后（build 已产出 chatcut-build.json），用户进第 6 步包装/第 7 步导出之前。
输入：<工作>/animations.json + 每段一个自包含全屏不透明 MG HTML（用已装 iart skills 的方法写，ChatCut 原生渲染）。
产出：ChatCut 项目 V2「讲解动画」轨上若干 motion-graphic；隐藏与插片重叠的字幕卡；<工作>/animations-state.json。
说明：--dry-run 只校验计划、算好帧位并打印，不连接 ChatCut、不写任何文件。
      时长按 iart talking-head-b-roll 的 C 类覆盖经验建议 3–8 秒；超出只 warn，不硬拒。`)
}

function loadPlan(work, planFile) {
  const errors = [], warnings = []
  const file = planFile ? path.resolve(planFile) : path.join(work, 'animations.json')
  if (!fs.existsSync(file)) die(`找不到动画插片计划：${file}`)
  const plan = readJson(file, null)
  if (!plan || typeof plan !== 'object') die(`计划不是有效 JSON：${file}`)
  // 独立技能用法：没有 video-hybrid 的 chatcut-build.json 时，读 animations.json 里的 chatcut 元信息。
  const build = readJson(path.join(work, 'chatcut-build.json'), null) || (plan.chatcut && typeof plan.chatcut === 'object' ? plan.chatcut : null)
  if (!build) die(`缺目标项目元信息：请提供 ${path.join(work, 'chatcut-build.json')}（video-hybrid 产物），或在 animations.json 写 chatcut:{projectId,timelineId,fps,width,height,totalFrames}`)
  const fps = Number(build.fps)
  if (!(fps > 0)) die('目标项目元信息缺有效 fps')
  const totalFrames = Number(build.totalFrames)
  if (!Number.isInteger(totalFrames) || totalFrames <= 0) die('目标项目元信息缺有效 totalFrames')
  if (plan.version !== 1) errors.push(`animations.json version 必须为 1，收到 ${JSON.stringify(plan.version)}`)
  if (!Array.isArray(plan.covers) || !plan.covers.length) die('animations.json 的 covers 必须是非空数组')
  if (plan.covers.length > 12) warnings.push(`一次 ${plan.covers.length} 段插片偏多：确认不是把整片变成幻灯片`)
  const hideCaptions = plan.hideCaptions !== false
  const seen = new Set(); const covers = []
  for (let i = 0; i < plan.covers.length; i++) {
    const c = plan.covers[i] || {}; const id = String(c.id || `c${i + 1}`)
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(id)) errors.push(`covers[${i}].id 只允许字母数字_-（1–24 字符），收到 ${JSON.stringify(c.id)}`)
    if (seen.has(id)) errors.push(`covers[${i}].id 重复：${id}`); seen.add(id)
    const htmlRaw = c.html || c.source || ''
    const html = path.isAbsolute(String(htmlRaw)) ? String(htmlRaw) : path.resolve(work, String(htmlRaw || ''))
    if (!htmlRaw || !fs.existsSync(html) || !fs.statSync(html).isFile()) errors.push(`${id}: 找不到 MG 源 html（${htmlRaw || '空'}）-> ${html}`)
    if (html && fs.existsSync(html) && fs.statSync(html).size > 400000) warnings.push(`${id}: MG 源 ${path.basename(html)} 超过 400KB（ChatCut 限 100,000 字符源码，过大可能被拒）`)
    let startFrame = Number.isFinite(Number(c.startFrame)) && c.startFrame !== null && c.startFrame !== '' ? Math.round(Number(c.startFrame)) : (Number.isFinite(Number(c.startSec)) ? Math.round(Number(c.startSec) * fps) : NaN)
    let durationFrames = Number.isFinite(Number(c.durationFrames)) && c.durationFrames !== null && c.durationFrames !== '' ? Math.round(Number(c.durationFrames)) : (Number.isFinite(Number(c.durationSec)) ? Math.round(Number(c.durationSec) * fps) : NaN)
    if (!Number.isInteger(startFrame) || startFrame < 0) errors.push(`${id}: startFrame/startSec 无效`)
    if (!Number.isInteger(durationFrames) || durationFrames < 1) errors.push(`${id}: durationFrames/durationSec 无效`)
    if (Number.isInteger(startFrame) && Number.isInteger(durationFrames)) {
      const endFrame = startFrame + durationFrames
      if (startFrame >= totalFrames) errors.push(`${id}: startFrame ${startFrame} 超出时间线总帧 ${totalFrames}`)
      if (endFrame > totalFrames) errors.push(`${id}: endFrame ${endFrame} 超出时间线总帧 ${totalFrames}`)
      const sec = durationFrames / fps
      if (sec < 2.9 || sec > 8.2) warnings.push(`${id}: 覆盖 ${sec.toFixed(3)}s，超出 iart C 类全屏覆盖建议 3–8s；如非刻意请调整`)
      covers.push({ id, label: String(c.label || id), html, assetName: String(c.assetName || `讲解动画 · ${c.label || id}`), startFrame, durationFrames, endFrame, startSec: +(startFrame / fps).toFixed(3), endSec: +(endFrame / fps).toFixed(3), durationSec: +sec.toFixed(3) })
    }
  }
  covers.sort((a, b) => a.startFrame - b.startFrame)
  for (let i = 1; i < covers.length; i++) if (covers[i].startFrame < covers[i - 1].endFrame) errors.push(`插片区间重叠：${covers[i - 1].id} [${covers[i - 1].startFrame},${covers[i - 1].endFrame}) 与 ${covers[i].id} [${covers[i].startFrame},${covers[i].endFrame})`)
  return { file, plan, build, fps, totalFrames, hideCaptions, covers, errors, warnings }
}

function overlapsFor(cards, covers, fps) {
  const hidden = []
  for (const c of cards) {
    if (c.hidden) continue
    const us0 = c.startFrame != null ? c.startFrame / fps * 1e6 : (Number(c.start) || 0)
    const us1 = c.endFrame != null ? c.endFrame / fps * 1e6 : (Number(c.end) || 0)
    const hit = covers.find((v) => us1 > v.startFrame / fps * 1e6 && us0 < v.endFrame / fps * 1e6)
    if (hit) hidden.push({ id: c.id || c.cardId, startMs: Math.round((Number(c.start) || 0) / 1000), endMs: Math.round((Number(c.end) || 0) / 1000), text: c.text || '', coverId: hit.id })
  }
  return hidden
}

async function doApply() {
  const work = path.resolve(arg('work', '.'))
  const p = loadPlan(work, arg('plan'))
  if (p.errors.length) die('animations.json 校验失败：\n - ' + p.errors.join('\n - '))
  for (const c of p.covers) { c.htmlBytes = fs.statSync(c.html).size; c.htmlSha256 = sha256(c.html) }
  const stateFile = path.join(work, 'animations-state.json')
  if (fs.existsSync(stateFile) && !flag('dry-run')) die(`已有 animations-state.json：动画可能已贴入。重做/替换请先在 ChatCut 里清理旧项，或让 Agent 按安装说明走后处理（本工具首版不自动覆盖）。`)
  if (flag('dry-run')) {
    outJson({ ok: true, dryRun: true, work, plan: p.file, projectId: p.build.projectId, timelineId: p.build.timelineId, fps: p.fps, totalFrames: p.totalFrames, canvas: [p.build.width, p.build.height], hideCaptions: p.hideCaptions, covers: p.covers, warnings: p.warnings })
    return
  }
  const cc = await createChatCut({ clientName: 'dsh-video-hybrid-anim-insert', timeoutMs: 180000 })
  let report = null
  try {
    for (const k of ['projectId', 'timelineId']) if (!p.build[k]) throw new Error(`目标项目元信息缺 ${k}（chatcut-build.json 或 animations.json chatcut）`)
    const beforeB = jd(await cc.call('read_billing', {})); const creditsBefore = beforeB?.availableCredits ?? null
    const projectId = p.build.projectId, timelineId = p.build.timelineId, width = Number(p.build.width), height = Number(p.build.height)
    if (!(width > 0) || !(height > 0)) throw new Error('目标项目元信息缺有效 width/height')
    const pushedCovers = []
    for (const c of p.covers) {
      const durationUs = Math.max(Math.ceil((c.durationFrames / p.fps + 0.12) * 1e6), Math.ceil(Number(c.durationFrames) / p.fps * 1e6))
      const r = jd(await cc.call('push_asset', { projectId, filePath: c.html, type: 'motion-graphic', name: c.assetName, width, height, duration: durationUs }, 180000))
      const pa = (r?.results || [])[0] || r
      if (pa?.success === false || !pa?.assetId) throw new Error(`${c.id} MG 导入失败：${JSON.stringify(r).slice(0, 900)}`)
      c.assetId = pa.assetId; c.assetWarnings = pa.warnings || r?.warnings || null; c.durationUs = durationUs; pushedCovers.push(c)
    }
    const tracksRes = jd(await cc.call('edit_track', { projectId, timelineId, action: 'list' }, 30000)); let tracks = tracksRes?.tracks || []
    let track = tracks.find((t) => t.type === 'video' && t.name === '讲解动画'); let trackCreated = false
    if (!track) {
      await cc.call('edit_track', { projectId, timelineId, action: 'create', type: 'video', name: '讲解动画' }, 30000)
      const again = jd(await cc.call('edit_track', { projectId, timelineId, action: 'list' }, 30000)); tracks = again?.tracks || []
      track = tracks.find((t) => t.type === 'video' && t.name === '讲解动画'); trackCreated = true
    }
    if (!track?.id) throw new Error('建/找 V2「讲解动画」轨失败：' + JSON.stringify(tracks).slice(0, 700))
    for (const c of p.covers) {
      const r = jd(await cc.call('edit_item', { projectId, timelineId, adds: [{ type: 'motion-graphic', assetId: c.assetId, trackId: track.id, startFrame: c.startFrame, durationFrames: c.durationFrames }] }, 120000))
      const added = (r?.adds || [])[0]
      if (!added?.id || added.startFrame !== c.startFrame || added.durationFrames !== c.durationFrames) throw new Error(`${c.id} 落位失败或回读不符：${JSON.stringify(r).slice(0, 900)}`)
      c.itemId = added.id; c.trackId = added.trackId || track.id
    }
    let captionsInfo = { hide: false, hidden: [] }
    if (p.hideCaptions && !flag('keep-captions')) {
      const rc = await readAllCaptions(cc, { projectId, timelineId, pageSize: 100 })
      const hidden = overlapsFor(rc.cards, p.covers, p.fps)
      if (hidden.length) {
        const res = jd(await cc.call('edit_captions', { projectId, timelineId, action: 'delete_cards', cardIds: hidden.map((x) => x.id), revision: rc.revision }, 30000))
        captionsInfo = { hide: true, hidden, hiddenReturned: res?.hidden ?? null, revisionBefore: rc.revision, revisionAfter: res?.revision ?? null }
      } else captionsInfo = { hide: true, hidden: [], note: '没有字幕卡与插片区间重叠' }
    }
    const afterB = jd(await cc.call('read_billing', {})); const creditsAfter = afterB?.availableCredits ?? null
    const state = {
      version: 1, tool: 'anim-insert.mjs', appliedAt: nowIso(), work, plan: p.file,
      projectId, timelineId, fps: p.fps, width, height, totalFrames: p.totalFrames,
      trackId: track.id, trackName: track.name || '讲解动画', trackCreated,
      covers: p.covers.map((c) => ({ id: c.id, label: c.label, html: c.html, htmlSha256: c.htmlSha256, htmlBytes: c.htmlBytes, assetName: c.assetName, assetId: c.assetId, assetWarnings: c.assetWarnings || null, durationUs: c.durationUs, itemId: c.itemId, trackId: c.trackId, startFrame: c.startFrame, endFrame: c.endFrame, durationFrames: c.durationFrames, startSec: c.startSec, endSec: c.endSec, durationSec: c.durationSec })),
      captions: captionsInfo, creditsBefore, creditsAfter, warnings: p.warnings,
    }
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n', 'utf8')
    report = { ok: creditsBefore === creditsAfter, applied: true, stateFile, projectId, timelineId, trackId: track.id, covers: state.covers.map((c) => ({ id: c.id, label: c.label, range: [c.startFrame, c.endFrame], startSec: c.startSec, endSec: c.endSec, assetId: c.assetId, itemId: c.itemId })), captionsHidden: captionsInfo.hidden.length, creditsBefore, creditsAfter, warnings: p.warnings }
    if (creditsBefore !== creditsAfter) report.error = `ChatCut 积分变化 ${creditsBefore} → ${creditsAfter}（请核对账单）`
  } finally { await cc.close().catch(() => {}) }
  outJson(report)
  if (!report.ok) process.exitCode = 1
}

async function doCheck() {
  const work = path.resolve(arg('work', '.'))
  const state = readJson(path.join(work, 'animations-state.json'), null)
  const build = readJson(path.join(work, 'chatcut-build.json'), null) || (state ? { projectId: state.projectId, timelineId: state.timelineId, fps: state.fps, totalFrames: state.totalFrames } : null)
  const errors = [], warnings = []
  if (!state) die(`缺 animations-state.json（还没 apply）：${work}`)
  if (build && state.projectId !== build.projectId) errors.push(`state.projectId ${state.projectId} ≠ 目标项目 ${build.projectId}`)
  if (build && state.timelineId !== build.timelineId) errors.push(`state.timelineId ${state.timelineId} ≠ 目标时间线 ${build.timelineId}`)
  if (!Array.isArray(state.covers) || !state.covers.length) errors.push('state.covers 为空')
  for (const c of state.covers || []) {
    for (const k of ['assetId', 'itemId', 'trackId']) if (!c[k]) errors.push(`${c.id}: state 缺 ${k}`)
    if (!Number.isInteger(c.startFrame) || !Number.isInteger(c.durationFrames) || c.startFrame < 0 || c.durationFrames < 1) errors.push(`${c.id}: state 帧位无效`)
    if (c.html && fs.existsSync(c.html)) { const h = sha256(c.html); if (c.htmlSha256 && h !== c.htmlSha256) warnings.push(`${c.id}: ${path.basename(c.html)} 自 apply 后已修改（sha 变化）；ChatCut 渲染是否自动取新源未在本工具验证，改版请重新预览确认`) } else if (c.html) warnings.push(`${c.id}: 源文件不在 ${c.html}；ChatCut 的 MG 链接源文件，别移动/删除`)
  }
  if (state.creditsBefore != null && state.creditsAfter != null && state.creditsBefore !== state.creditsAfter) errors.push(`积分前后变化：${state.creditsBefore} → ${state.creditsAfter}`)
  if (flag('render') && errors.length === 0) {
    const cc = await createChatCut({ clientName: 'dsh-video-hybrid-anim-check', timeoutMs: 180000 })
    try {
      const tl = jd(await cc.call('preview_timeline', { projectId: state.projectId, timelineId: state.timelineId, views: ['timeline'], limit: 100 }, 120000))
      const text = tl?.text || ''
      for (const c of state.covers) {
        // ChatCut 时间线文本的 safe ID 是去掉连字符后的前 10 个十六进制字符；同时核对播放区间与类型，避免同名素材误判。
        const safeId = String(c.itemId || '').replace(/-/g, '').slice(0, 10)
        const needle = `[${c.startFrame},${c.endFrame}) motion-graphic ${safeId} `
        if (!safeId || !text.includes(needle)) errors.push(`${c.id}: 当前时间线回读里找不到 [${c.startFrame},${c.endFrame}) 的 motion-graphic ${safeId}（被删/挪位/项目不一致）`)
      }
      const rc = await readAllCaptions(cc, { projectId: state.projectId, timelineId: state.timelineId, pageSize: 100 })
      const vis = overlapsFor(rc.cards, state.covers, Number(state.fps) || Number(build.fps))
      for (const h of vis) errors.push(`字幕卡 ${h.id} (${h.startMs}–${h.endMs}ms “${h.text.slice(0, 20)}”) 仍可见并与 ${h.coverId} 重叠`)
      const frames = []
      for (const c of state.covers) {
        for (const f of [c.startFrame - 12, c.startFrame + 4, c.startFrame + Math.floor(c.durationFrames / 2), c.endFrame - 4, c.endFrame + 8]) {
          const v = Math.max(0, Math.min(Number(state.totalFrames) - 1, f)); if (!frames.includes(v)) frames.push(v)
        }
      }
      const pv = await cc.call('preview_timeline', { projectId: state.projectId, timelineId: state.timelineId, views: ['viewer'], viewerFrames: frames.slice(0, 25), saveFrames: false }, 420000)
      const pj = jd(pv); const ptext = pj?.text || ''
      const m = /frames\s+(\d+)\/(\d+)\s+rendered/.exec(ptext)
      const renderedOk = Boolean(m && m[1] === m[2])
      if (!renderedOk) errors.push('ChatCut 原生预览没有全部帧渲染成功：' + (m?.[0] || '未看到 frames N/N rendered'))
      const ab = jd(await cc.call('read_billing', {})); const creditsNow = ab?.availableCredits ?? null
      if (state.creditsAfter != null && creditsNow != null && creditsNow !== state.creditsAfter) warnings.push(`当前可用积分 ${creditsNow} 与 apply 后记录 ${state.creditsAfter} 不同（可能是其他操作消耗；本次 check 只读）`)
      outJson({ ok: errors.length === 0, check: 'render', projectId: state.projectId, timelineId: state.timelineId, covers: state.covers.map((c) => ({ id: c.id, itemId: c.itemId, range: [c.startFrame, c.endFrame], startSec: c.startSec, endSec: c.endSec })), captionsVisible: rc.cards.length, visibleOverlaps: vis.length, framesRequested: frames.slice(0, 25), framesRender: m?.[0] || null, creditsNow, warnings, errors })
      if (errors.length) process.exitCode = 1
    } finally { await cc.close().catch(() => {}) }
  } else {
    outJson({ ok: errors.length === 0, check: 'state', projectId: state.projectId, timelineId: state.timelineId, covers: state.covers, captionsHidden: state.captions?.hidden?.length || 0, creditsBefore: state.creditsBefore, creditsAfter: state.creditsAfter, note: flag('render') ? '有前置错误，未连接 ChatCut 做渲染检查' : '仅检查本地记录；加 --render 才会连 ChatCut 回读时间线/字幕/渲染抽查帧', warnings, errors })
    if (errors.length) process.exitCode = 1
  }
}

if (cmd === 'help' || cmd === '--help' || cmd === '-h') usage()
else if (cmd === 'apply') { try { await doApply() } catch (e) { die(briefErr(e)) } }
else if (cmd === 'check') { try { await doCheck() } catch (e) { die(briefErr(e)) } }
else { usage(); process.exit(2) }
