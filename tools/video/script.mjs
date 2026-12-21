#!/usr/bin/env node
/**
 * script.mjs —— 脚本对照：把「打算说的话」（分句脚本）和「实际说的话」（听写）逐句对齐
 *
 * [INPUT] --work 工作目录（内含 asr.json）或 --asr 直接指定；--script 分句脚本文本
 * [OUTPUT] <work>/脚本对照.md + script-check.json；stdout 一行结论
 * [POS] tools/video 下的独立 CLI；听写之后、挑 Take 之前跑，决定「补录什么」
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 *
 * 三类问题：
 *   漏说 —— 脚本里有、嘴上没出现的句子（最常见，尤其是改稿后忘词）
 *   多说 —— 嘴上说了、脚本里没有（跑题、即兴加的过渡句）
 *   重说 —— 同一句说了两遍以上（挑 Take 的输入；只提示，不自动选）
 * 判据全是字面相似度，不调模型：它只能发现「话不一样」，发现不了「意思不一样」。
 */
import fs from 'node:fs'
import path from 'node:path'

const PUNCT = /[。，,、！？!?；;：:.…\-—"'“”‘’()（）\[\]【】《》\s]/g
const GAP = 0.55        // 词间隔超过它，算换句
const THRESHOLD = 0.55  // 相似度低于它，不算同一句
const WINDOW = 3        // 允许跳过错位的句数（口播顺序大体是线性的）

export const norm = (s) => String(s ?? '').replace(PUNCT, '').toLowerCase()

export function bigrams(s) {
  const out = []
  if (s.length === 1) return [s]
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2))
  return out
}

/** Dice 系数：只比字面，判「是不是同一句」够用了 */
export function dice(a, b) {
  if (!a || !b) return 0
  if (a === b) return 1
  const A = bigrams(a)
  const B = bigrams(b)
  const bag = new Map()
  for (const g of A) bag.set(g, (bag.get(g) || 0) + 1)
  let hit = 0
  for (const g of B) {
    const c = bag.get(g) || 0
    if (c > 0) { hit++; bag.set(g, c - 1) }
  }
  return (2 * hit) / (A.length + B.length)
}

/**
 * 解析分句脚本。一行一句。
 * 支持：`1. 大家好，今天讲剪辑` / `- 大家好` / `大家好 | 备注：抬头看镜头`
 * 跳过空行与 `//`、`>`、`<!--` 开头的注释。
 */
export function parseScript(text) {
  const out = []
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    let line = raw.trim()
    if (!line) continue
    if (/^(\/\/|>|<!--)/.test(line)) continue
    line = line.replace(/^[-*+]\s*/, '').replace(/^\d+\s*[.、)）]\s*/, '')
    const parts = line.split(/\s*[|\t]\s*/)
    const body = parts[0].trim()
    if (!body) continue
    out.push({
      no: out.length + 1,
      text: body,
      note: parts.slice(1).join(' | ').trim() || null,
      norm: norm(body),
    })
  }
  return out
}

/** 听写 → 句块（按停顿切句，不按 ASR 的 segment 切，后者常把两句并一段） */
export function spokenBlocks(asr, { gap = GAP } = {}) {
  const words = []
  for (const seg of asr.segments || []) {
    for (const w of seg.words || []) {
      const n = norm(w.word)
      if (!n) continue
      words.push({ text: n, raw: String(w.word ?? ''), start: w.start, end: w.end })
    }
  }
  words.sort((a, b) => a.start - b.start)
  const blocks = []
  let cur = null
  for (const w of words) {
    if (!cur) { cur = { words: [w], start: w.start, end: w.end }; continue }
    if (w.start - cur.end > gap) { blocks.push(cur); cur = { words: [w], start: w.start, end: w.end }; continue }
    cur.words.push(w)
    cur.end = w.end
  }
  if (cur) blocks.push(cur)
  for (const b of blocks) {
    b.norm = b.words.map((w) => w.text).join('')
    b.text = b.words.map((w) => w.raw).join('')
  }
  return blocks
}

/**
 * 顺序对齐：脚本逐句往下走，在窗口内找最像的句块。
 * 对不上 → 漏说；没被用掉的句块 → 像某句就是重说，不像就是多说。
 */
export function compare(script, blocks, { threshold = THRESHOLD, window = WINDOW } = {}) {
  const rows = []
  const used = new Set()
  let p = 0

  for (const s of script) {
    let best = -1
    let bestSim = 0
    for (let k = p; k < Math.min(blocks.length, p + window + 1); k++) {
      if (used.has(k)) continue
      const sim = dice(s.norm, blocks[k].norm)
      if (sim > bestSim) { bestSim = sim; best = k }
    }
    if (best >= 0 && bestSim >= threshold) {
      used.add(best)
      rows.push({ line: s, block: blocks[best], index: best, sim: bestSim, verdict: 'match' })
      p = best + 1
    } else {
      rows.push({ line: s, block: null, index: -1, sim: bestSim, verdict: 'missing' })
    }
  }

  const extra = []
  for (let k = 0; k < blocks.length; k++) {
    if (used.has(k)) continue
    let bestLine = -1
    let bestSim = 0
    script.forEach((s, i) => {
      const sim = dice(s.norm, blocks[k].norm)
      if (sim > bestSim) { bestSim = sim; bestLine = i }
    })
    const verdict = bestSim >= threshold && bestLine >= 0 ? 'repeat' : 'extra'
    extra.push({ index: k, block: blocks[k], sim: bestSim, line: verdict === 'repeat' ? script[bestLine] : null, verdict })
  }
  return { rows, extra }
}

const fmtTime = (t) => {
  const m = Math.floor(t / 60)
  const s = (t % 60).toFixed(1)
  return `${m}:${s.padStart(4, '0')}`
}

export function renderMarkdown({ script, blocks, result, title }) {
  const missing = result.rows.filter((r) => r.verdict === 'missing')
  const repeated = result.extra.filter((e) => e.verdict === 'repeat')
  const extras = result.extra.filter((e) => e.verdict === 'extra')
  const matched = result.rows.filter((r) => r.verdict === 'match')
  const L = []

  L.push(`# 脚本对照${title ? ` · ${title}` : ''}`, '')
  L.push(`脚本 ${script.length} 句 / 嘴上 ${blocks.length} 句`, '')
  L.push('## 结论', '')
  L.push(`- 对得上 ${matched.length} 句`)
  L.push(`- **漏说 ${missing.length} 句**${missing.length ? '（脚本里有、嘴上没出现）' : ''}`)
  L.push(`- **重说 ${repeated.length} 处**${repeated.length ? '（同一句说了不止一遍）' : ''}`)
  L.push(`- **多说 ${extras.length} 句**${extras.length ? '（嘴上说了、脚本里没有）' : ''}`)
  L.push('')

  if (missing.length) {
    L.push('## 漏说（要补录）', '', '| # | 脚本原句 | 备注 |', '| --- | --- | --- |')
    for (const m of missing) L.push(`| ${m.line.no} | ${m.line.text} | ${m.line.note ?? ''} |`)
    L.push('')
  }
  if (repeated.length) {
    L.push('## 重说（挑 Take 时只留一遍）', '', '| 脚本第几句 | 位置 | 说的话 | 相似度 |', '| --- | --- | --- | --- |')
    for (const e of repeated) {
      L.push(`| ${e.line.no} | ${fmtTime(e.block.start)} | ${e.block.text} | ${(e.sim * 100).toFixed(0)}% |`)
    }
    L.push('')
  }
  if (extras.length) {
    L.push('## 多说（脚本外的话，确认要不要留）', '', '| 位置 | 说的话 |', '| --- | --- |')
    for (const e of extras) L.push(`| ${fmtTime(e.block.start)} | ${e.block.text} |`)
    L.push('')
  }
  L.push('## 逐句', '', '| 脚本 | 嘴上 | 位置 | 相似 | 判定 |', '| --- | --- | --- | --- | --- |')
  for (const r of result.rows) {
    const pos = r.block ? fmtTime(r.block.start) : '—'
    const said = r.block ? r.block.text : '—'
    const verdict = r.verdict === 'match' ? (r.sim >= 0.8 ? '对得上' : '大致对得上') : '漏说'
    L.push(`| ${r.line.no}. ${r.line.text} | ${said} | ${pos} | ${(r.sim * 100).toFixed(0)}% | ${verdict} |`)
  }
  L.push('')
  L.push('> 只比字面：换个说法说出来会被判成「漏说 + 多说」，按实际听感人工取舍。')
  return L.join('\n')
}

// ---------------- CLI ----------------
function main() {
  const a = { gap: GAP, threshold: THRESHOLD, window: WINDOW }
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = argv[i + 1]
    if (k === '--work') { a.work = v; i++ }
    else if (k === '--asr') { a.asr = v; i++ }
    else if (k === '--script') { a.script = v; i++ }
    else if (k === '--out') { a.out = v; i++ }
    else if (k === '--title') { a.title = v; i++ }
    else if (k === '--threshold') { a.threshold = Number(v); i++ }
  }
  if (!a.script) throw new Error('缺 --script（分句脚本文件）')
  const asrFile = a.asr || (a.work ? path.join(a.work, 'asr.json') : null)
  if (!asrFile || !fs.existsSync(asrFile)) throw new Error(`找不到 asr.json：${asrFile ?? '未指定'}`)
  const scriptFile = path.resolve(a.script)
  if (!fs.existsSync(scriptFile)) throw new Error(`找不到脚本：${scriptFile}`)

  const script = parseScript(fs.readFileSync(scriptFile, 'utf8'))
  if (!script.length) throw new Error('脚本里没有可用的句子（一行一句，别整段堆一行）')
  const blocks = spokenBlocks(JSON.parse(fs.readFileSync(asrFile, 'utf8')), { gap: a.gap })
  const result = compare(script, blocks, { threshold: a.threshold, window: a.window })

  const md = renderMarkdown({ script, blocks, result, title: a.title })
  const outDir = a.work ? path.resolve(a.work) : path.dirname(scriptFile)
  const mdFile = a.out ? path.resolve(a.out) : path.join(outDir, '脚本对照.md')
  fs.writeFileSync(mdFile, md, 'utf8')

  const missing = result.rows.filter((r) => r.verdict === 'missing').length
  const repeated = result.extra.filter((e) => e.verdict === 'repeat').length
  const extras = result.extra.filter((e) => e.verdict === 'extra').length
  const jsonFile = path.join(path.dirname(mdFile), 'script-check.json')
  fs.writeFileSync(jsonFile, JSON.stringify({
    script: script.length, spoken: blocks.length,
    matched: result.rows.length - missing, missing, repeated, extras,
    rows: result.rows.map((r) => ({
      no: r.line.no, text: r.line.text, said: r.block?.text ?? null,
      at: r.block ? Number(r.block.start.toFixed(2)) : null,
      sim: Number(r.sim.toFixed(3)), verdict: r.verdict,
    })),
    extra: result.extra.map((e) => ({
      text: e.block.text, at: Number(e.block.start.toFixed(2)),
      sim: Number(e.sim.toFixed(3)), verdict: e.verdict, lineNo: e.line?.no ?? null,
    })),
  }, null, 2), 'utf8')

  console.log(`脚本对照 → ${mdFile}`)
  console.log(`对得上 ${script.length - missing}/${script.length} 句；漏说 ${missing}；重说 ${repeated}；多说 ${extras}`)
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
if (invokedDirectly) {
  try { main() } catch (e) { console.error('ERROR', e.message); process.exit(1) }
}
