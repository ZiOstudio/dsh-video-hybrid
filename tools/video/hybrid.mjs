#!/usr/bin/env node
/**
 * hybrid.mjs —— 混合剪辑流水线的本地编排（默认路线是 ChatCut 主台，本文件主要做 takes/script/adopt 与离线兜底）
 *
 * [INPUT] --work 工作目录（内含 cuts.json 或 segments.json+srt、project.json）
 *         --fps 覆盖输出帧率（默认跟随源片；project.json 的 timeline.fps 也可指定）
 * [OUTPUT] 归档：成品与交付说明 → <归档根>\成品\<片名>\<片名>-vN.mp4 + <片名>-vN-交付说明.md（盘不在进 归档待同步.json）；
 *         原片底档 → <归档根>\视频原素材\<片名>\（开工 prepare 自动备份，盘不在进 原素材待备份.json）；
 *         工作目录 → prepare.json / cuts.json / asr.json / subs-draft.srt / final-vN.mp4 / 交付说明.md / state.json / 脚本对照.md（不写 G 盘）。
 * [POS] tools/video 的本地编排层；主路线（ChatCut 主台）由 chatcut-bridge.mjs 驱动。
 *       真正渲染在 render-final.mjs，听写在 jianqi.mjs，交付说明在 delivery.mjs，挑 Take 在 takes.mjs，脚本对照在 script.mjs。
 *       审阅页 / feedback.json / apply / watch 已按用户 2026-12-20 决定取消；改版在 ChatCut 内完成。
 * [PROTOCOL] 变更时更新此头部，然后检查 AGENTS.md
 *
 * 用法：
 *   node hybrid.mjs prepare --title <片名> --work <本地工作目录> --material <本地素材目录> --input <原片> [--input <第二路原片>] [--script <口播稿.md>]
 *                            # 开工：原片拷本地工作副本 + 备份 G 原素材底档（盘不在排队）+ 脚本快照 + 写 prepare.json
 *   node hybrid.mjs draft --input <源视频> --work <目录>
 *   node hybrid.mjs full  --input <源视频> --work <目录> [--segments s.json --srt a.srt] [--head 90]
 *   node hybrid.mjs takes --work <目录>
 *   node hybrid.mjs script --work <目录> [--script 脚本.md]
 *   node hybrid.mjs adopt --work <目录> --video <外部已渲染 mp4> [--input <源视频>]  # 采纳 ChatCut 导出的成片：进版本号 + 交付说明 + 归档（不生成审阅页）
 *   node hybrid.mjs sync-output --work <目录>  # 移动硬盘接上后，补拷 归档待同步.json 的成品与交付说明、原素材待备份.json 的原片
 *   node hybrid.mjs verify --work <工作目录> [--allow-fallback] [--allow-manual-export]  # 只读交付门禁：验收 prepare/听写/字幕/成片/交付说明/归档/版本/导出源；本地 full 须 --allow-fallback；手动 --out 成片须 --allow-manual-export
 */
import { FFPROBE, ARCHIVE_ROOT, OUTPUT_DIR, SOURCE_ARCHIVE_DIR } from './runtime-config.mjs'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const NODE = process.execPath
const RENDER = path.join(HERE, 'render-final.mjs')
const DELIVER = path.join(HERE, 'delivery.mjs')
const TAKES = path.join(HERE, 'takes.mjs')
const SCRIPT = path.join(HERE, 'script.mjs')

const argv = process.argv.slice(2)
const mode = argv[0]
const arg = (k, d) => {
  const i = argv.indexOf(`--${k}`)
  return i >= 0 ? argv[i + 1] : d
}
const argAll = (k) => {
  const out = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${k}` && i + 1 < argv.length) { out.push(argv[i + 1]); i++ }
  }
  return out
}
const flag = (k) => argv.includes(`--${k}`)

const input = arg('input')
const work = path.resolve(arg('work', input ? path.join(path.dirname(input), 'hybrid') : '.'))
if (!['prepare', 'verify', 'draft', 'full', 'takes', 'script', 'adopt', 'sync-output'].includes(mode)) {
  console.error('用法: node hybrid.mjs <prepare|verify|draft|full|takes|script|adopt|sync-output> --work <目录> ...（prepare: --title --material --input ...；详见文件头）')
  process.exit(2)
}
if ((mode === 'prepare' || mode === 'verify') && !arg('work')) {
  console.error(`${mode} 需要 --work <本地工作目录>`)
  process.exit(2)
}
if (mode !== 'verify') fs.mkdirSync(work, { recursive: true })

const stateFile = path.join(work, 'state.json')
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { version: 0, history: [] }
const saveState = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf8')

const projectFile = path.join(work, 'project.json')
const proj = fs.existsSync(projectFile) ? JSON.parse(fs.readFileSync(projectFile, 'utf8')) : {}
const sub = proj.subtitles || {}
const style = {
  fontSize: sub.fontSize ?? 54,
  marginV: sub.marginV ?? 86,
  bold: sub.bold !== false,
  outline: sub.outline ?? 1,
  shadow: sub.shadow ?? 2,
}
const T = proj.timeline?.transition ?? 0.3

// 挑 Take 生效后，切点与字幕都要临时改用 takes.mjs 产出的那一份
let cutsOverride = null
let srtOverride = null

function run(script, args, label) {
  const t0 = Date.now()
  const r = spawnSync(NODE, [script, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const secs = ((Date.now() - t0) / 1000).toFixed(1)
  if (r.status !== 0) {
    console.error(`[${label}] 失败 (${r.status})\n${(r.stderr || '').slice(-2000)}`)
    process.exit(1)
  }
  console.log(`[${label}] ${secs}s`)
  return { secs, out: r.stdout }
}

function sourceArgs() {
  const segments = arg('segments', proj.segmentsFile)
  const srt = srtOverride || arg('srt', proj.srtFile)
  if (segments && fs.existsSync(path.resolve(segments))) {
    const a = ['--segments', path.resolve(segments)]
    if (srt && fs.existsSync(path.resolve(srt))) a.push('--srt', path.resolve(srt))
    return a
  }
  const cuts = cutsOverride || path.join(work, 'cuts.json')
  const asr = path.join(work, 'asr.json')
  if (!fs.existsSync(cuts)) {
  console.error(`找不到切点：${cuts}\n先跑听写（node jianqi.mjs --input <源视频> --out <工作目录> --dry；默认 Qwen3-ASR-1.7B），或传 --segments/--srt`)
    process.exit(1)
  }
  return ['--cuts', cuts, '--asr', asr]
}

function render(outFile, extra = []) {
  if (!input) { console.error('缺 --input 源视频'); process.exit(2) }
  // 本地兜底优先用人工改过的 subs-draft.srt（旧名 subs-fixed.srt 兼容）；都没有才回退到 asr 自动断句
  const srtArg = arg('srt', proj.srtFile)
  const srtCandidates = [srtOverride, srtArg ? path.resolve(work, srtArg) : null, path.join(work, 'subs-draft.srt'), path.join(work, 'subs-fixed.srt')].filter(Boolean)
  const chosenSrt = srtCandidates.find((p) => fs.existsSync(p)) || srtCandidates[0]
  const args = ['--input', path.resolve(input), ...sourceArgs(), '--out', outFile,
    '--transition', String(T), '--font-size', String(style.fontSize), '--margin-v', String(style.marginV),
    '--outline', String(style.outline), '--shadow', String(style.shadow), ...extra]
  if (fs.existsSync(chosenSrt)) args.push('--srt', chosenSrt)
  if (style.bold) args.push('--bold')
  const fps = arg('fps', proj.timeline?.fps)
  if (fps) args.push('--fps', String(fps))
  // 开头优先：--head 90 只出前 90 秒；也可在 project.json 写 timeline.head
  const head = arg('head', proj.timeline?.head)
  if (head) args.push('--head', String(head))
  return run(RENDER, args, path.basename(outFile))
}

/** 出片后写交付说明.md；失败不影响成片，只告警 */
function deliver(out, version) {
  try {
    const r = run(DELIVER, ['--work', work, '--video', path.resolve(out),
      '--title', filmTitle, '--version', String(version),
      ...(cutsOverride ? ['--cuts', cutsOverride] : [])], '交付说明.md')
    const info = JSON.parse(r.out.trim().split('\n').slice(-30).join('\n'))
    console.log(`交付说明: ${info.file}`)
    return info
  } catch (e) {
    console.warn('交付说明生成失败（成片不受影响）:', e.message)
    return null
  }
}

/** 脚本对照：工作目录里有分句脚本就跑一遍；没有就跳过（不是每片都有脚本） */
function findScript() {
  const explicit = arg('script', proj.script)
  if (explicit) return path.resolve(explicit)
  for (const name of ['脚本.md', '脚本.txt', 'script.md', 'script.txt']) {
    const p = path.join(work, name)
    if (fs.existsSync(p)) return p
  }
  return null
}
function scriptCheck() {
  const s = findScript()
  if (!s) return null
  try {
    const r = run(SCRIPT, ['--work', work, '--script', s, '--title', filmTitle], '脚本对照')
    console.log(r.out.trim())
    return r.out
  } catch (e) {
    console.warn('脚本对照失败（不影响成片）:', e.message)
    return null
  }
}

const filmTitle = arg('title', proj.title || (input ? path.basename(input, path.extname(input)) : '未命名'))
// 归档根：默认 G 盘；测试/换盘用环境变量覆盖（不要指向真实 G 做自检）
const PENDING_FILE = path.join(work, '归档待同步.json')
const SOURCE_PENDING_FILE = path.join(work, '原素材待备份.json')
const readList = (file) => { try { const a = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(a) ? a : [] } catch { return [] } }
const writeList = (file, list) => {
  if (list.length) fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8')
  else if (fs.existsSync(file)) fs.rmSync(file, { force: true })
}
const readPending = () => readList(PENDING_FILE)
const writePending = (list) => writeList(PENDING_FILE, list)
const readSourcePending = () => readList(SOURCE_PENDING_FILE)
const writeSourcePending = (list) => writeList(SOURCE_PENDING_FILE, list)

function sha256File(file) {
  const h = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024)
    let n
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n))
  } finally { fs.closeSync(fd) }
  return h.digest('hex')
}
function sameContent(a, b) {
  const sa = fs.statSync(a), sb = fs.statSync(b)
  if (!sa.isFile() || !sb.isFile() || sa.size !== sb.size) return false
  return sha256File(a) === sha256File(b)
}
/** 拷原片/脚本到目标：同一路径或内容相同跳过；同名不同内容拒绝覆盖（原文件不动） */
function copyOriginal(src, dst, label) {
  const s = path.resolve(src), d = path.resolve(dst)
  if (s === d) return { state: 'same-path', copied: false }
  if (fs.existsSync(d)) {
    if (sameContent(s, d)) return { state: 'same-content', copied: false }
    const err = new Error(`${label}目标已存在且内容不同，未覆盖：${d}（请先改名或确认后手动处理；原文件没有动）`)
    err.code = 'ARCHIVE_CONFLICT'
    throw err
  }
  fs.mkdirSync(path.dirname(d), { recursive: true })
  fs.copyFileSync(s, d, fs.constants.COPYFILE_EXCL)
  return { state: 'copied', copied: true }
}

/** 把还没同步的成品与交付说明补拷到成品目录（<成品>/<片名>/）；返回仍待同步的条目 */
function flushPending() {
  let pending = readPending()
  if (!pending.length) return []
  if (!fs.existsSync(OUTPUT_DIR)) {
    if (!fs.existsSync(path.dirname(OUTPUT_DIR))) return pending
    try { fs.mkdirSync(OUTPUT_DIR, { recursive: true }) } catch { return pending }
  }
  const remain = []
  for (const it of pending) {
    try {
      if (!fs.existsSync(it.finalPath)) { console.warn(`⚠ 待同步条目缺本地文件，跳过：${it.finalPath}`); remain.push(it); continue }
      const destDir = it.title ? path.join(OUTPUT_DIR, it.title) : OUTPUT_DIR // 旧条目无 title：按历史平铺补拷
      const outMp4 = path.join(destDir, it.destMp4)
      const outMd = path.join(destDir, it.destMd || `${path.basename(it.destMp4, '.mp4')}-交付说明.md`)
      const hasMd = Boolean(it.mdPath && fs.existsSync(it.mdPath))
      // O1：旧版本文件不可覆盖；同名不同内容保留在待同步队列，等人工处理
      if (fs.existsSync(outMp4) && !sameContent(it.finalPath, outMp4)) {
        console.warn(`⚠ 补同步冲突：归档目标已存在且内容不同，未覆盖，保留待同步条目：${outMp4}`); remain.push(it); continue
      }
      if (hasMd && fs.existsSync(outMd) && !sameContent(it.mdPath, outMd)) {
        console.warn(`⚠ 补同步冲突：交付说明目标已存在且内容不同，未覆盖，保留待同步条目：${outMd}`); remain.push(it); continue
      }
      fs.mkdirSync(destDir, { recursive: true })
      const rm = copyOriginal(it.finalPath, outMp4, '成品补同步成片：')
      const rmd = hasMd ? copyOriginal(it.mdPath, outMd, '成品补同步交付说明：') : null
      if (!hasMd) console.warn(`⚠ ${it.destMp4} 没有交付说明快照，只归档了成片`)
      console.log(`${rm.copied || rmd?.copied ? '成品（补同步）已归档' : '成品（补同步）已在归档（内容相同，未覆盖）'}: ${outMp4}`)
    } catch (e) { console.warn(`⚠ 补同步失败 ${it.destMp4}：${e.message}`); remain.push(it) }
  }
  writePending(remain)
  return remain
}

/** 把移动硬盘没接时暂存的原始素材补备份到 视频原素材/<片名>/；返回仍待备份的条目 */
function flushSourcePending() {
  const pending = readSourcePending()
  if (!pending.length) return []
  if (!fs.existsSync(path.dirname(SOURCE_ARCHIVE_DIR))) return pending
  const remain = []
  for (const it of pending) {
    try {
      if (!fs.existsSync(it.localPath)) { console.warn(`⚠ 原片待备份条目缺本地副本，跳过：${it.localPath}`); remain.push(it); continue }
      const target = path.join(SOURCE_ARCHIVE_DIR, it.title, it.filename)
      const r = copyOriginal(it.localPath, target, '原片备份：')
      console.log(r.copied ? `原片（补备份）已归档: ${target}` : `原片（补备份）已在档: ${target}`)
    } catch (e) { console.warn(`⚠ 原片补备份失败 ${it.filename}：${e.message}`); remain.push(it) }
  }
  writeSourcePending(remain)
  return remain
}

/** O4：sync-output 补拷成功后，把 state.history[].delivered 与 chatcut-result 的归档路径回写 */
function backfillArchivedRecords(items) {
  if (!Array.isArray(items) || !items.length) return
  const statePath = path.join(work, 'state.json')
  let st = null
  let stChanged = false
  try { st = JSON.parse(fs.readFileSync(statePath, 'utf8')) } catch {}
  const resultPath = path.join(work, 'chatcut-result.json')
  let res = null
  let resChanged = false
  try { res = JSON.parse(fs.readFileSync(resultPath, 'utf8')) } catch {}
  for (const it of items) {
    if (!it || !it.title || !it.version || !it.destMp4 || !it.destMd) continue
    const destDir = path.join(OUTPUT_DIR, it.title)
    const outMp4 = path.join(destDir, it.destMp4)
    const outMd = path.join(destDir, it.destMd)
    if (!fs.existsSync(outMp4) || !fs.existsSync(outMd)) continue
    if (st && Array.isArray(st.history)) {
      for (const h of st.history) {
        if (Number(h.version) === Number(it.version) && (h.mode === 'adopt' || h.mode === 'full') && h.delivered !== outMp4) {
          h.delivered = outMp4
          stChanged = true
        }
      }
    }
    if (res && res.ok === true && Number(res.version) === Number(it.version)) {
      let touched = false
      if (res.deliveredPath !== outMp4) { res.deliveredPath = outMp4; touched = true }
      if (res.deliveredMdPath !== outMd) { res.deliveredMdPath = outMd; touched = true }
      if (res.archiveStatus !== 'archived') { res.archiveStatus = 'archived'; touched = true }
      if (touched) { res.archive = `成品与交付说明已归档到 ${destDir}`; resChanged = true }
    }
  }
  if (stChanged) fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8')
  if (resChanged) fs.writeFileSync(resultPath, JSON.stringify(res, null, 2), 'utf8')
}

/** 把定稿 mp4 与当期《交付说明.md》复制到成品目录：成品/<片名>/<片名>-vN.mp4 + <片名>-vN-交付说明.md。
 *  移动硬盘不在/复制失败时写入 归档待同步.json，成片留工作目录；接上盘后跑 sync-output 或下次归档时自动补拷。
 *  只归档成片与交付说明；ChatCut 项目、chatcut-build.json、chatcut-dual.json 只留工作目录。 */
function archiveOutput(title, version, finalPath) {
  flushPending()
  flushSourcePending()
  const mdSrc = path.join(work, '交付说明.md')
  const mdSnap = path.join(work, `交付说明-v${version}.md`)
  if (fs.existsSync(mdSrc)) fs.copyFileSync(mdSrc, mdSnap)
  else console.warn('⚠ 没有交付说明.md，归档只含成片')
  const destMp4 = `${title}-v${version}.mp4`
  const destMd = `${title}-v${version}-交付说明.md`
  const entry = { title, version, finalPath: path.resolve(finalPath), mdPath: fs.existsSync(mdSnap) ? mdSnap : null, destMp4, destMd, at: new Date().toISOString() }
  const dropPending = () => writePending(readPending().filter((x) => !(x.title === title && x.destMp4 === destMp4)))
  try {
    if (!fs.existsSync(OUTPUT_DIR) && !fs.existsSync(path.dirname(OUTPUT_DIR))) {
      const pending = readPending().filter((x) => !(x.title === title && x.destMp4 === destMp4))
      pending.push(entry); writePending(pending)
      console.warn(`⚠ 成品目录不可用（移动硬盘没插？）：${OUTPUT_DIR}\n  成片与交付说明已本地暂存（${PENDING_FILE}）；插上盘后跑 node hybrid.mjs sync-output --work "${work}"，或下次归档时自动补拷`)
      return null
    }
    const destDir = path.join(OUTPUT_DIR, title)
    const outMp4 = path.join(destDir, destMp4)
    const outMd = path.join(destDir, destMd)
    // O1：归档只增不改；目标已存在且内容不同就拒绝并报警，不覆盖旧版本、不伪装成待同步
    if (fs.existsSync(outMp4) && !sameContent(entry.finalPath, outMp4)) {
      console.warn(`⚠ 成品归档冲突：${outMp4} 已存在且内容不同，未覆盖；本次不覆盖旧版本（请用新的 vN 或人工处理），未写入待同步队列`)
      return null
    }
    if (entry.mdPath && fs.existsSync(outMd) && !sameContent(entry.mdPath, outMd)) {
      console.warn(`⚠ 交付说明归档冲突：${outMd} 已存在且内容不同，未覆盖；本次不覆盖旧版本，未写入待同步队列`)
      return null
    }
    fs.mkdirSync(destDir, { recursive: true })
    const rm = copyOriginal(entry.finalPath, outMp4, '成品归档成片：')
    const rmd = entry.mdPath ? copyOriginal(entry.mdPath, outMd, '成品归档交付说明：') : null
    dropPending()
    const already = !rm.copied && (!entry.mdPath || !rmd.copied)
    console.log(already ? '成品已在归档（内容相同，未覆盖）:' : '成品已归档:', outMp4)
    if (entry.mdPath) console.log(rmd.copied ? '交付说明已归档:' : '交付说明已在归档（内容相同，未覆盖）:', outMd)
    return outMp4
  } catch (e) {
    if (e.code === 'ARCHIVE_CONFLICT') { console.warn(`⚠ 归档冲突，未覆盖旧文件：${e.message}`); return null }
    const pending = readPending().filter((x) => !(x.title === title && x.destMp4 === destMp4))
    pending.push(entry); writePending(pending)
    console.warn(`⚠ 归档到成品目录失败（成片仍留在工作目录）：${e.message}`)
    return null
  }
}
// ---------- prepare：开工登记（原片→本地素材工作副本；原片→G 原素材底档，盘不在排队；可选脚本文稿快照）----------
if (mode === 'prepare') {
  const title = String(arg('title', proj.title || '')).trim()
  if (!title) { console.error('prepare 需要 --title <片名>'); process.exit(2) }
  // O6：片名直接用作归档子目录名，提前拒绝 Windows 非法字符/保留名，避免建出怪目录或归档失败
  if (/[\x00-\x1f<>:"/\\|?*]/.test(title) || /[. ]$/.test(title) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(title)) {
    console.error(`片名不能含 Windows 文件名禁用字符（\\ / : * ? " < > | 或控制字符），不能以点或空格结尾，也不能是 CON/PRN/AUX/NUL/COM1-9/LPT1-9：收到 "${title}"`)
    process.exit(2)
  }
  const materialArg = arg('material')
  if (!materialArg) { console.error('prepare 需要 --material <本地素材目录>（例如 ...\\剪辑\\素材\\<片名>）'); process.exit(2) }
  const inputArgs = argAll('input')
  if (!inputArgs.length) { console.error('prepare 需要至少一个 --input <原片>（双机位传两次）'); process.exit(2) }
  if (proj.title && proj.title !== title) {
    console.error(`project.json 已有标题 "${proj.title}"，与 --title "${title}" 不一致；请用同一位片名，或手动确认后改 project.json`)
    process.exit(2)
  }
  const materialDir = path.resolve(materialArg)
  const sourcesIn = [...new Set(inputArgs.map((p) => path.resolve(p)))]
  for (const p of sourcesIn) {
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) { console.error('找不到原片文件：' + p); process.exit(2) }
  }
  const seenName = new Map()
  for (const p of sourcesIn) {
    const n = path.basename(p).toLowerCase()
    if (seenName.has(n)) { console.error(`两路原片文件名相同（${path.basename(p)}），本地素材目录会冲突；请先改成不同文件名`); process.exit(2) }
    seenName.set(n, p)
  }
  const sourceParent = path.dirname(SOURCE_ARCHIVE_DIR)
  const sourceRootReady = fs.existsSync(sourceParent)
  fs.mkdirSync(materialDir, { recursive: true })
  const sources = []
  let failed = false
  for (const src of sourcesIn) {
    const filename = path.basename(src)
    const localPath = path.join(materialDir, filename)
    let archived = false
    let pendingBackup = false
    try {
      const r = copyOriginal(src, localPath, '本地素材副本：')
      console.log(`${r.copied ? '本地素材副本已放' : '本地素材副本已在'}：${localPath}`)
    } catch (e) {
      console.error('✗ ' + e.message)
      failed = true
      sources.push({ filename, input: src, localPath: null, archivePath: null, pendingBackup: false })
      continue
    }
    const archivePath = path.join(SOURCE_ARCHIVE_DIR, title, filename)
    const queueWithoutThis = readSourcePending().filter((x) => !(x.title === title && x.filename === filename))
    if (!sourceRootReady) {
      pendingBackup = true
      queueWithoutThis.push({ title, filename, localPath, at: new Date().toISOString() })
      console.warn(`⚠ 原片底档目录暂不可用（移动硬盘没插？）：${sourceParent}\n  原片已留本机素材副本，并记入 ${SOURCE_PENDING_FILE}；插上盘后跑 sync-output 或下次归档自动补拷`)
    } else {
      try {
        const r = copyOriginal(localPath, archivePath, '原片底档：')
        archived = true
        console.log(`${r.copied ? '原片已备份到底档' : '原片已在底档'}：${archivePath}`)
      } catch (e) {
        failed = true
        queueWithoutThis.push({ title, filename, localPath, at: new Date().toISOString() })
        console.error('✗ ' + e.message)
      }
    }
    writeSourcePending(queueWithoutThis)
    sources.push({ filename, input: src, localPath, archivePath: archived ? archivePath : null, pendingBackup })
  }
  let script = null
  const scriptArg = arg('script')
  if (scriptArg) {
    const scriptSrc = path.resolve(scriptArg)
    if (!fs.existsSync(scriptSrc)) { console.error('找不到脚本文件：' + scriptSrc); process.exit(2) }
    const ext = path.extname(scriptSrc).toLowerCase()
    if (!['.md', '.txt'].includes(ext)) { console.error('--script 只支持 .md / .txt（先导出文本稿）'); process.exit(2) }
    const snapshot = path.join(work, ext === '.txt' ? '脚本.txt' : '脚本.md')
    try {
      const r = copyOriginal(scriptSrc, snapshot, '脚本快照：')
      script = { source: scriptSrc, snapshot }
      console.log(`${r.copied ? '脚本文稿快照已放' : '脚本文稿快照已在'}：${snapshot}`)
    } catch (e) { console.error('✗ ' + e.message); failed = true }
  }
  if (!proj.title) { proj.title = title; fs.writeFileSync(projectFile, JSON.stringify(proj, null, 2), 'utf8') }
  const manifest = { title, work, materialDir, preparedAt: new Date().toISOString(), sources, script }
  fs.writeFileSync(path.join(work, 'prepare.json'), JSON.stringify(manifest, null, 2), 'utf8')
  console.log(JSON.stringify({
    ok: !failed, mode: 'prepare', title, work, materialDir, archiveSourceDir: SOURCE_ARCHIVE_DIR,
    prepareJson: path.join(work, 'prepare.json'), sources, script, pendingBackups: readSourcePending().length,
  }, null, 2))
  process.exit(failed ? 1 : 0)
}
// ---------- verify：只读交付门禁（未通过不许宣称完成；不写任何文件）----------
if (mode === 'verify') {
  const errors = [], warnings = []
  const samePath = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase()
  const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }
  const report = { ok: false, mode: 'verify', route: null, fallback: false, exportSource: null, title: null, work, version: null, finalPath: null, deliveryMd: null, archiveStatus: 'unknown', deliveredPath: null, deliveredMdPath: null, spec: null, warnings, errors }
  const finishVerify = () => {
    report.ok = errors.length === 0
    console.log(JSON.stringify(report, null, 2))
    process.exit(report.ok ? 0 : 1)
  }
  if (!fs.existsSync(work) || !fs.statSync(work).isDirectory()) {
    errors.push(`工作目录不存在：${work}`)
    finishVerify()
  }
  const parseJsonFile = (name) => {
    const p = path.join(work, name)
    if (!isFile(p)) { errors.push(`缺 ${name}（没走完整流程，或不是新方案产物）`); return null }
    try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch (e) { errors.push(`${name} 不是有效 JSON：${e.message}`); return null }
  }
  const manifest = parseJsonFile('prepare.json')
  const projFile = parseJsonFile('project.json')
  const stateObj = parseJsonFile('state.json')
  const cuts = parseJsonFile('cuts.json')
  const asr = parseJsonFile('asr.json')
  if (cuts && (!Array.isArray(cuts.ranges) || !cuts.ranges.length)) errors.push('cuts.json 没有有效保留区间 ranges（不像 jianqi 听写切点产物）')
  if (asr && (!asr || typeof asr !== 'object')) errors.push('asr.json 无有效内容')
  const srtFile = path.join(work, 'subs-draft.srt')
  if (!isFile(srtFile) || fs.statSync(srtFile).size === 0) errors.push('缺字幕初稿 subs-draft.srt（或为空）')
  else if (!fs.readFileSync(srtFile, 'utf8').includes('-->')) errors.push('subs-draft.srt 无字幕时间码（不像人校后的 SRT）')
  // 片名与 prepare 登记
  const title = String(projFile?.title || manifest?.title || '').trim()
  report.title = title || null
  if (!title) errors.push('缺片名（project.json / prepare.json）')
  if (manifest && !(Array.isArray(manifest.sources) && manifest.sources.length)) errors.push('prepare.json 没有原片登记（sources 为空）')
  if (projFile?.title && manifest?.title && projFile.title !== manifest.title) errors.push(`project.json 标题「${projFile.title}」与 prepare.json「${manifest.title}」不一致`)
  // 版本、成片、交付说明
  const version = Number(stateObj?.version)
  report.version = Number.isInteger(version) && version >= 1 ? version : null
  if (!report.version) errors.push('state.json 没有有效版本号（version >= 1）')
  let finalPath = null, deliveryMd = null
  if (report.version) {
    finalPath = path.join(work, `final-v${version}.mp4`)
    deliveryMd = path.join(work, '交付说明.md')
    report.finalPath = finalPath
    report.deliveryMd = deliveryMd
    if (!isFile(finalPath) || fs.statSync(finalPath).size === 0) errors.push(`缺工作目录成片 final-v${version}.mp4（或为空）`)
    if (!isFile(deliveryMd) || fs.statSync(deliveryMd).size === 0) errors.push('缺 交付说明.md（或为空）')
  }
  // 收尾路线：必须是 ChatCut 主台 adopt；本地 full 只有显式 --allow-fallback 才按兜底验收
  const history = Array.isArray(stateObj?.history) ? stateObj.history : []
  const entry = report.version ? [...history].reverse().find((h) => Number(h.version) === version) : null
  if (report.version && !entry) errors.push(`state.history 没有第 ${version} 版收尾记录`)
  let build = null, result = null
  if (entry?.mode === 'adopt') {
    report.route = 'chatcut-main'
    build = parseJsonFile('chatcut-build.json')
    result = parseJsonFile('chatcut-result.json')
    if (build && (!build.projectId || !build.timelineId)) errors.push('chatcut-build.json 缺 projectId / timelineId')
    if (result) {
      report.exportSource = result.exportSource || null
      if (result.ok !== true) errors.push('chatcut-result.json 的 ok 不是 true')
      if (Number(result.version) !== version) errors.push(`chatcut-result.json 版本 ${result.version} 与 state 第 ${version} 版不一致`)
      if (build?.projectId && result.projectId !== build.projectId) errors.push('chatcut-result 与 chatcut-build 的 projectId 不一致')
      if (build?.timelineId && result.timelineId !== build.timelineId) errors.push('chatcut-result 与 chatcut-build 的 timelineId 不一致')
      if (result.finalPath && finalPath && !samePath(result.finalPath, finalPath)) errors.push('chatcut-result.finalPath 不是当前 final-vN.mp4')
      if (result.creditsBefore == null || result.creditsAfter == null) errors.push('chatcut-result 缺积分前后记录，不能核对点数零消耗')
      else if (result.creditsBefore !== result.creditsAfter) errors.push(`ChatCut 积分变化 ${result.creditsBefore} → ${result.creditsAfter}，违反点数零消耗`)
      if (result.exportSource === 'chatcut-local-export') {
        if (!result.exportTaskId) errors.push('chatcut-result 缺 ChatCut 本地导出任务号 exportTaskId（不是正常自动导出产物）')
      } else if (result.exportSource === 'manual-out') {
        if (!flag('allow-manual-export')) errors.push('这一版走的是 --out 手动指定成片（没有 ChatCut 导出任务号），不能按正常自动导出验收；确认是用户从 ChatCut 界面手动导出后，才可加 --allow-manual-export 重验并在交付里写明“手动导出”')
        else warnings.push('手动 --out 成片（已显式 --allow-manual-export）：交付时必须写明“手动导出”，不能冒充正常 ChatCut 自动导出')
      } else {
        errors.push('chatcut-result 缺 exportSource（无法确认来自 ChatCut 本地导出；旧记录或手工拼凑不算）')
      }
    }
  } else if (entry?.mode === 'full') {
    report.route = 'local-fallback'
    report.fallback = true
    if (!flag('allow-fallback')) errors.push('最新成片是本地 full 兜底，不是 ChatCut 主台；只有断网/ChatCut 登录不了/紧急出片才允许，并须加 --allow-fallback 重验、在交付里写明“本地兜底”')
    else warnings.push('本地 full 兜底成片（已显式 --allow-fallback）：交付时必须写明兜底原因，不能当成 ChatCut 主台成片')
  } else if (entry) {
    errors.push(`state.history 第 ${version} 版模式是 "${entry.mode}"，不是成片收尾（应为 adopt；本地兜底为 full）`)
  }
  // 归档：成品\<片名>\<片名>-vN.mp4 + 同版交付说明；盘不在则必须在待同步队列
  let expectedMp4 = null, expectedMd = null
  if (title && report.version) {
    expectedMp4 = path.join(OUTPUT_DIR, title, `${title}-v${version}.mp4`)
    expectedMd = path.join(OUTPUT_DIR, title, `${title}-v${version}-交付说明.md`)
    const archived = isFile(expectedMp4) && isFile(expectedMd)
    if (archived) {
      report.archiveStatus = 'archived'
      report.deliveredPath = expectedMp4
      report.deliveredMdPath = expectedMd
      if (finalPath && isFile(finalPath) && !sameContent(finalPath, expectedMp4)) errors.push('归档成片与工作目录 final-vN.mp4 内容不一致（可能不是同一版）')
      if (deliveryMd && isFile(deliveryMd) && !sameContent(deliveryMd, expectedMd)) errors.push('归档的交付说明与工作目录 交付说明.md 内容不一致')
      if (result?.deliveredPath && !samePath(result.deliveredPath, expectedMp4)) errors.push(`chatcut-result.deliveredPath 不符合 成品/<片名>/<片名>-vN.mp4 规则：${result.deliveredPath}`)
      if (result?.deliveredMdPath && !samePath(result.deliveredMdPath, expectedMd)) errors.push(`chatcut-result.deliveredMdPath 不符合 成品/<片名>/<片名>-vN-交付说明.md 规则：${result.deliveredMdPath}`)
    } else {
      const pend = readPending().find((x) => x.title === title && x.destMp4 === `${title}-v${version}.mp4`)
      if (pend) {
        report.archiveStatus = 'pending'
        if (finalPath && pend.finalPath && !samePath(pend.finalPath, finalPath)) errors.push('归档待同步条目的 finalPath 不是当前 final-vN.mp4')
        if (!pend.mdPath || !isFile(pend.mdPath)) errors.push('归档待同步条目缺交付说明快照')
        if (result?.deliveredPath) errors.push('chatcut-result 声称已归档，但成品目录没有对应成片与交付说明')
        warnings.push('移动硬盘没接或归档目录不可用：成品与交付说明在本地待同步队列，接上后跑 sync-output；交付时必须写明“归档待同步”')
      } else {
        report.archiveStatus = 'missing'
        errors.push(`归档缺失：${expectedMp4} 与同版交付说明不在，也不在 归档待同步.json（接上盘后 sync-output 或重跑归档）`)
      }
    }
  }
  const rawPending = readSourcePending()
  if (rawPending.length) warnings.push(`原片底档还有 ${rawPending.length} 条待备份（原素材待备份.json），接上后 sync-output 一起补拷`)
  // O5：盘在时核对原片底档存在且与本地素材副本一致；盘不在时本地副本/待备份队列至少要有其一
  if (manifest && Array.isArray(manifest.sources) && manifest.sources.length) {
    const rawRootReady = fs.existsSync(path.dirname(SOURCE_ARCHIVE_DIR))
    for (const s of manifest.sources) {
      const filename = s?.filename
      if (!filename) { errors.push('prepare.json 的原片登记缺 filename'); continue }
      const localCopy = s.localPath || null
      const rawTarget = s.archivePath || path.join(SOURCE_ARCHIVE_DIR, title, filename)
      const localOk = Boolean(localCopy && isFile(localCopy))
      const pendingEntry = rawPending.find((p) => p.title === title && p.filename === filename)
      const pendingHit = Boolean(pendingEntry)
      const pendingCopyOk = Boolean(pendingEntry?.localPath && isFile(pendingEntry.localPath))
      if (rawRootReady) {
        if (!isFile(rawTarget)) errors.push(pendingHit ? `原片底档尚未补到 G：${rawTarget}（待备份队列还有 ${filename}，先跑 sync-output）` : `原片底档缺失：${rawTarget}（原片 ${filename} 不在 G 原素材，也不在待备份队列）`)
        else if (localOk && !sameContent(localCopy, rawTarget)) errors.push(`原片底档内容与本地素材副本不一致：${rawTarget}`)
        else if (!localOk) warnings.push(`本地素材副本不在（G 原片底档在）：${filename}`)
      } else if (localOk) {
        warnings.push(`移动硬盘不可用：本次无法核对原片底档 ${filename}，本地素材副本在`)
      } else if (pendingCopyOk) {
        warnings.push(`原片底档待备份：${filename} 在 原素材待备份.json，接盘后 sync-output 补拷`)
      } else {
        errors.push(`原片底档不可核对，且本地素材副本不在：${filename}`)
      }
    }
  }
  // 可选增项：讲解动画插片（没有 animations-state.json 的片子零影响；有则核对回执、帧位、字幕隐藏与积分）
  {
    const animStateFile = path.join(work, 'animations-state.json')
    if (isFile(animStateFile)) {
      let anim = null
      try { anim = JSON.parse(fs.readFileSync(animStateFile, 'utf8')) } catch (e) { errors.push('animations-state.json 不是有效 JSON：' + e.message) }
      if (anim) {
        const aerr = (m) => errors.push('讲解动画：' + m)
        const coverList = Array.isArray(anim.covers) ? anim.covers : []
        report.animations = { count: coverList.length, ids: coverList.map((c) => c?.id).filter(Boolean), trackId: anim.trackId || null, captionsHidden: Array.isArray(anim.captions?.hidden) ? anim.captions.hidden.length : null, creditsBefore: anim.creditsBefore ?? null, creditsAfter: anim.creditsAfter ?? null, covers: coverList.map((c) => ({ id: c?.id || null, itemId: c?.itemId || null, startFrame: c?.startFrame ?? null, endFrame: c?.endFrame ?? null })) }
        if (anim.version !== 1) aerr(`animations-state.json version 应为 1，收到 ${JSON.stringify(anim.version)}`)
        if (!coverList.length) aerr('animations-state.json covers 为空')
        if (anim.creditsBefore == null || anim.creditsAfter == null) aerr('animations-state.json 缺积分前后记录')
        else if (anim.creditsBefore !== anim.creditsAfter) aerr(`积分变化 ${anim.creditsBefore} → ${anim.creditsAfter}，违反点数零消耗`)
        if (report.route !== 'chatcut-main') aerr(`找到 animations-state.json，但这一版不是 ChatCut 主台（route=${report.route || 'unknown'}）；讲解动画只支持主台 ChatCut 渲染`)
        if (build && anim.projectId && anim.projectId !== build.projectId) aerr(`animations-state.projectId 与 chatcut-build 不一致`)
        if (build && anim.timelineId && anim.timelineId !== build.timelineId) aerr(`animations-state.timelineId 与 chatcut-build 不一致`)
        const fpsA = Number(anim.fps || build?.fps || 0)
        const totalFramesA = Number(build?.totalFrames || anim.totalFrames || 0)
        const sortedA = [...coverList].filter((c) => c && Number.isInteger(c.startFrame) && Number.isInteger(c.durationFrames)).sort((a, b) => a.startFrame - b.startFrame)
        if (sortedA.length !== coverList.length) aerr('有插片的 startFrame/durationFrames 不是整数')
        for (let i = 0; i < sortedA.length; i++) {
          const c = sortedA[i], end = c.startFrame + c.durationFrames
          if (!c.id || !c.itemId || !c.assetId || !c.trackId) aerr(`插片 ${c.id || i} 缺 id/itemId/assetId/trackId 回执`)
          if (c.startFrame < 0 || c.durationFrames < 1) aerr(`插片 ${c.id || i} 帧位无效 [${c.startFrame},+${c.durationFrames})`)
          if (totalFramesA && end > totalFramesA) aerr(`插片 ${c.id || i} endFrame ${end} 超出时间线 ${totalFramesA} 帧`)
          if (Number.isInteger(c.endFrame) && c.endFrame !== end) aerr(`插片 ${c.id || i} endFrame ${c.endFrame} ≠ startFrame+durationFrames ${end}`)
          if (i > 0 && c.startFrame < sortedA[i - 1].startFrame + sortedA[i - 1].durationFrames) aerr(`插片 ${sortedA[i - 1].id} 与 ${c.id} 重叠`)
          if (fpsA > 0 && (c.durationFrames / fpsA < 2.9 || c.durationFrames / fpsA > 8.2)) warnings.push(`讲解动画 ${c.id}：时长 ${(c.durationFrames / fpsA).toFixed(2)}s 超出建议 3–8s`)
        }
      }
    }
  }
  // 成片可解码（不是空壳或改名假文件）
  if (finalPath && isFile(finalPath) && fs.statSync(finalPath).size > 0) {
    const probe = spawnSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,duration:format=duration', '-of', 'json', finalPath], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
    if (probe.status !== 0) errors.push('ffprobe 读不了 final-vN.mp4（成片损坏或不是有效视频）')
    else {
      try {
        const pj = JSON.parse(probe.stdout)
        const s = pj.streams?.[0]
        if (!s) errors.push('final-vN.mp4 没有视频流')
        else {
          report.spec = { codec: s.codec_name, width: s.width, height: s.height, duration: Number(s.duration ?? pj.format?.duration ?? 0) }
          if (!(report.spec.duration > 0)) errors.push('final-vN.mp4 时长为 0 或不可读')
        }
      } catch (e) { errors.push('ffprobe 输出无法解析：' + e.message) }
    }
  }
  finishVerify()
}
// ---------- takes：挑 Take 分析（同句录了几遍 → 候选 + 推荐，不动成片）----------
if (mode === 'takes') {
  const cutsT = path.join(work, 'cuts-takes.json')
  const srtT = path.join(work, 'subs-takes.srt')
  const r = run(TAKES, ['--work', work, '--emit-cuts', cutsT, '--emit-srt', srtT,
    ...(input ? ['--source', path.resolve(input)] : [])], 'blocks.json')
  console.log(r.out.trim())
  console.log('\n下一步：核对 blocks.json 的 pick（只出候选）；换遍与切点在 ChatCut 主台里手动调。审阅页/feedback 已取消。')
  process.exit(0)
}

// ---------- script：脚本对照（打算说的 vs 实际说的）----------
if (mode === 'script') {
  const s = findScript()
  if (!s) {
    console.error('工作目录里没有脚本（脚本.md / 脚本.txt / script.md / script.txt），或用 --script 指定')
    process.exit(2)
  }
  const r = run(SCRIPT, ['--work', work, '--script', s, '--title', filmTitle], '脚本对照')
  console.log(r.out.trim())
  console.log(`\n报告：${path.join(work, '脚本对照.md')}`)
  process.exit(0)
}

// ---------- draft：720p 粗剪，无字幕无转场 ----------
if (mode === 'draft') {
  const out = path.join(work, 'draft.mp4')
  render(out, ['--no-subs', '--no-trans', '--scale', '720'])
  state.history.push({ mode, at: new Date().toISOString(), out })
  saveState()
  console.log('粗剪稿:', out)
  process.exit(0)
}

// ---------- full：跟随源片分辨率的完整稿（仅本地兜底，不缩放、不强制 1080p，不生成审阅页） ----------
if (mode === 'full') {
  state.version += 1
  const out = path.join(work, `final-v${state.version}.mp4`)
  render(out, ['--expand'])
  state.history.push({ mode, at: new Date().toISOString(), out, version: state.version })
  saveState()
  deliver(out, state.version)
  state.history[state.history.length - 1].delivered = archiveOutput(filmTitle, state.version, out)
  saveState()
  scriptCheck()
  console.log(`第 ${state.version} 版:`, out)
  process.exit(0)
}

// ---------- adopt：外部渲染（ChatCut 免费层本地导出）的成片接回本地收尾链 ----------
// final-vN.mp4 + state + deliver + archive；不重新渲染、不生成审阅页（用户 2026-12-20 已取消审阅页/feedback/apply/watch）。
if (mode === 'adopt') {
  const video = arg('video')
  if (!video) { console.error('adopt 需要 --video <已渲染的 mp4>'); process.exit(2) }
  const srcV = path.resolve(video)
  if (!fs.existsSync(srcV)) { console.error('找不到外部成片：' + srcV); process.exit(2) }
  state.version += 1
  const out = path.join(work, `final-v${state.version}.mp4`)
  const same = path.resolve(out) === srcV
  if (!same) fs.copyFileSync(srcV, out)
  state.history.push({ mode: 'adopt', at: new Date().toISOString(), out, version: state.version, adoptedFrom: srcV })
  saveState()
  deliver(out, state.version)
  state.history[state.history.length - 1].delivered = archiveOutput(filmTitle, state.version, out)
  saveState()
  console.log(`第 ${state.version} 版（外部渲染采纳）:`, out)
  process.exit(0)
}

// ---------- sync-output：移动硬盘接上后，把本地暂存的成品与交付说明、原片底档待备份全部补拷 ----------
if (mode === 'sync-output') {
  const pendingBefore = readPending()
  const outBefore = pendingBefore.length
  const rawBefore = readSourcePending().length
  const outputParentReady = fs.existsSync(OUTPUT_DIR) || fs.existsSync(path.dirname(OUTPUT_DIR))
  if (!outputParentReady && outBefore) console.warn(`⚠ 成品目录不可用：${OUTPUT_DIR}；还有 ${outBefore} 条成品待同步，成片留在工作目录`)
  if (!fs.existsSync(path.dirname(SOURCE_ARCHIVE_DIR)) && rawBefore) console.warn(`⚠ 原片底档目录暂不可用：${path.dirname(SOURCE_ARCHIVE_DIR)}；还有 ${rawBefore} 条原片待备份`)
  const outRemain = flushPending()
  const rawRemain = flushSourcePending()
  if (outRemain.length < pendingBefore.length) {
    const flushed = pendingBefore.filter((p) => !outRemain.some((r) => r.title === p.title && r.destMp4 === p.destMp4))
    backfillArchivedRecords(flushed)
  }
  if (!outBefore && !rawBefore) {
    console.log('没有待同步的成品或原片；成品目录：', OUTPUT_DIR, '；原片底档目录：', SOURCE_ARCHIVE_DIR)
    process.exit(0)
  }
  if (!outRemain.length && !rawRemain.length) {
    console.log('待同步全部补拷完成 → 成品：', OUTPUT_DIR, '；原片底档：', SOURCE_ARCHIVE_DIR)
  } else {
    console.warn(`⚠ 还没补同步成功：成品 ${outRemain.length} 条，原片 ${rawRemain.length} 条；稍后或接好移动硬盘后再试`)
  }
  process.exit(outRemain.length || rawRemain.length ? 1 : 0)
}
