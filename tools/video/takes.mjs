#!/usr/bin/env node
/**
 * takes.mjs —— 挑 Take：把同一句录的几遍收成一块，按 5 个信号打分，给出推荐与理由
 *
 * [INPUT] --work 工作目录（内含 asr.json）/ --asr 直接指定 / --gap 断句间隔 / --threshold 聚类阈值
 *         --emit-cuts/--emit-srt 按选中的遍重建切点与字幕（可选 --source 源文件，给了就按音频能量吸附边界）
 * [OUTPUT] <work>/blocks.json + stdout 的人读报告（+ 可选 cuts.json / srt）
 * [POS] tools/video 下的独立 CLI；hybrid.mjs 在 draft 之前可调，render 侧消费 blocks.json
 * [PROTOCOL] 变更时更新此头部，然后检查 AGENTS.md
 *
 * 只出候选、不自动删：推荐项由用户点头（审阅页）后才影响切点。
 * 判据全在本地算，不调模型——转写错了它也会跟着错，所以永远只是「候选」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { computeRanges } from './jianqi.mjs'
import { loadEnvelope, refineRanges } from './audio-edit.mjs'

const GAP = 0.55          // 词间隔超过这个数，视为一句话结束
const THRESHOLD = 0.60    // 两遍的字面相似度门槛（Dice on bigrams）
const MIN_CHARS = 3       // 短于此的片段并入相邻句，不单独成块

// 纯语气词：聚类与打分时都要剔掉，否则「嗯」会把两句判断成不同
const FILLERS = new Set(['嗯', '呃', '额', '啊', '哦', '唉', '唔', '诶', '哎', '呀', '嘛', '哈'])
// 口头禅：不算语气词，但会扣分
const HABITS = ['那个', '这个', '就是', '然后', '其实', '怎么说', '对吧']

function parseArgs(argv) {
  const a = { gap: GAP, threshold: THRESHOLD }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = argv[i + 1]
    if (k === '--work') { a.work = v; i++ }
    else if (k === '--asr') { a.asr = v; i++ }
    else if (k === '--out') { a.out = v; i++ }
    else if (k === '--gap') { a.gap = Number(v); i++ }
    else if (k === '--threshold') { a.threshold = Number(v); i++ }
    else if (k === '--emit-cuts') { a.emitCuts = v; i++ }
    else if (k === '--emit-srt') { a.emitSrt = v; i++ }
    else if (k === '--picks-from') { a.picksFrom = v; i++ }
    else if (k === '--duration') { a.duration = Number(v); i++ }
    else if (k === '--source') { a.source = v; i++ }
  }
  if (!a.work && !a.asr) throw new Error('缺 --work 或 --asr')
  return a
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const clean = (s) => String(s ?? '').replace(/[。，,、！？!?；;：:\s…\-—"'“”]/g, '')
const srtTime = (t) => {
  const p2 = (n) => String(n).padStart(2, '0')
  const ms = Math.round((t - Math.floor(t)) * 1000)
  return `${p2(Math.floor(t / 3600))}:${p2(Math.floor((t % 3600) / 60))}:${p2(Math.floor(t % 60))},${String(ms).padStart(3, '0')}`
}

function flattenWords(asr) {
  const out = []
  for (const seg of asr?.segments || []) {
    for (const w of seg.words || []) {
      const text = clean(w.word)
      if (!text) continue
      out.push({ text, start: Number(w.start ?? 0), end: Number(w.end ?? 0), p: Number(w.probability ?? 1) })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** 按词间停顿切「一遍」 */
function segmentTakes(words, gap) {
  const takes = []
  let cur = []
  const flush = () => {
    if (!cur.length) return
    takes.push({
      start: cur[0].start,
      end: cur[cur.length - 1].end,
      words: cur,
      text: cur.map((w) => w.text).join(''),
    })
    cur = []
  }
  for (const w of words) {
    if (cur.length && w.start - cur[cur.length - 1].end > gap) flush()
    cur.push(w)
  }
  flush()

  // 太短的碎片并入前一段（多是「对」「好」这种被单独切开）
  const merged = []
  for (const t of takes) {
    if (t.text.length < MIN_CHARS && merged.length && t.start - merged[merged.length - 1].end < gap * 2) {
      const prev = merged[merged.length - 1]
      prev.words = prev.words.concat(t.words)
      prev.text += t.text
      prev.end = t.end
      continue
    }
    merged.push(t)
  }
  return merged.map((t, i) => ({ ...t, id: i + 1 }))
}

/** 归一化：剔语气词与口头禅，剩下的才是「说的内容」（仅用于聚类比对） */
function normalize(text) {
  let s = text
  for (const f of FILLERS) s = s.split(f).join('')
  for (const h of HABITS) s = s.split(h).join('')
  return s
}

/**
 * 扣分只数纯语气词与「连续重复」。
 * 「这个/那个」不进扣分——「这个功能」是正经说法，误扣会让正确的遍输给带口癖的遍。
 */
function countFillers(take) {
  let n = 0
  for (let i = 0; i < take.words.length; i++) {
    const t = take.words[i].text
    if (FILLERS.has(t)) n++
    else if (i > 0 && take.words[i - 1].text === t) n++
  }
  return n
}

function bigrams(s) {
  const out = []
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2))
  if (s.length === 1) out.push(s)
  return out
}

/** Dice 系数：两遍的字面重合度 */
function similarity(a, b) {
  if (!a.length || !b.length) return 0
  const bc = new Map()
  for (const g of bigrams(b)) bc.set(g, (bc.get(g) || 0) + 1)
  let hit = 0
  for (const g of bigrams(a)) {
    const n = bc.get(g) || 0
    if (n > 0) { hit++; bc.set(g, n - 1) }
  }
  return (2 * hit) / (bigrams(a).length + bigrams(b).length)
}

/** 5 个信号各自归一到 0–1，再加权 */
function scoreTake(take, clusterMedianDur) {
  const dur = Math.max(0.01, take.end - take.start)
  const chars = normalize(take.text).length
  const rate = chars / dur
  const speech = take.words.reduce((n, w) => n + Math.max(0, w.end - w.start), 0)
  const ratio = Math.min(1, speech / dur)
  const conf = take.words.reduce((n, w) => n + w.p, 0) / Math.max(1, take.words.length)
  const fillers = countFillers(take)

  // 完整性：末尾那个词置信度低、或者明显比同块其他遍短，都算截断
  const lastP = take.words[take.words.length - 1]?.p ?? 1
  let completeness = 1
  if (lastP < 0.5) completeness = 0.55
  if (clusterMedianDur && dur < clusterMedianDur * 0.6) completeness = Math.min(completeness, 0.6)

  const sConf = conf
  const sFiller = 1 / (1 + fillers * 0.9)
  const sRate = 1 - Math.min(1, Math.abs(rate - 4.5) / 3)
  const sRatio = ratio

  const total = sConf * 0.30 + sFiller * 0.20 + completeness * 0.20 + sRate * 0.15 + sRatio * 0.15

  const reasons = []
  if (fillers) reasons.push(`${fillers} 处口癖`)
  if (lastP < 0.5) reasons.push('尾词没听清')
  if (clusterMedianDur && dur < clusterMedianDur * 0.6) reasons.push('比其他遍短，疑似没录完')
  if (rate < 2.8) reasons.push('语速偏慢')
  if (rate > 7) reasons.push('语速偏快')
  if (ratio < 0.75) reasons.push('停顿占掉不少')

  return {
    total: Number(total.toFixed(3)),
    signals: {
      conf: Number(sConf.toFixed(3)), filler: Number(sFiller.toFixed(3)),
      complete: Number(completeness.toFixed(3)), rate: Number(sRate.toFixed(3)), ratio: Number(sRatio.toFixed(3)),
    },
    chars, rate: Number(rate.toFixed(2)), fillers, lastP: Number(lastP.toFixed(2)), reasons,
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const work = args.work ? path.resolve(args.work) : path.dirname(path.resolve(args.asr))
  const asrFile = path.resolve(args.asr || path.join(work, 'asr.json'))
  if (!fs.existsSync(asrFile)) throw new Error(`找不到 ${asrFile}`)
  const words = flattenWords(readJson(asrFile))
  if (!words.length) throw new Error('asr.json 里没有词级时间戳')

  const takes = segmentTakes(words, args.gap)

  // 贪心聚类：与已有簇的代表句比对，够像就归入
  const clusters = []
  for (const t of takes) {
    t.norm = normalize(t.text)
    let best = null
    let bestSim = 0
    for (const c of clusters) {
      const sim = similarity(t.norm, c.rep)
      if (sim > bestSim) { bestSim = sim; best = c }
    }
    if (best && bestSim >= args.threshold) { best.takes.push(t); best.sims.push(bestSim) }
    else clusters.push({ id: clusters.length + 1, rep: t.norm, takes: [t], sims: [1] })
  }

  // 打分 + 推荐
  const blocks = clusters.map((c) => {
    const durs = c.takes.map((t) => t.end - t.start).sort((a, b) => a - b)
    const median = durs[Math.floor(durs.length / 2)]
    const cands = c.takes.map((t) => {
      const s = scoreTake(t, c.takes.length > 1 ? median : 0)
      return { takeId: t.id, start: t.start, end: t.end, text: t.text, ...s }
    })
    // 同分优先后录（作者口径：条件相同取后一遍）
    const ranked = [...cands].sort((a, b) => b.total - a.total || b.start - a.start)
    return {
      id: c.id,
      repeat: c.takes.length,
      text: ranked[0].text,
      pick: ranked[0].takeId,
      candidates: ranked,
    }
  })

  // 沿用用户已经点过的选择（重算分数时不能把它覆盖回推荐）
  if (args.picksFrom) {
    const pf = path.resolve(args.picksFrom)
    if (fs.existsSync(pf)) {
      const prev = readJson(pf)
      let kept = 0
      for (const it of prev.items || []) {
        const b = blocks.find((x) => x.id === it.id)
        if (!b || !b.candidates.some((c) => c.takeId === it.pick)) continue
        if (b.pick !== it.pick) { b.pick = it.pick; kept++ }
      }
      if (kept) console.log(`沿用已选 ${kept} 处`)
    }
  }

  const multi = blocks.filter((b) => b.repeat > 1)
  const single = blocks.filter((b) => b.repeat === 1)
  const outFile = path.resolve(args.out || path.join(work, 'blocks.json'))
  fs.writeFileSync(outFile, JSON.stringify({
    generatedAt: new Date().toISOString(),
    asr: asrFile, gap: args.gap, threshold: args.threshold,
    takes: takes.length, blocks: blocks.length, multi: multi.length,
    items: blocks,
  }, null, 2), 'utf8')
  // ---- 按选中的遍生成切点（用户点头后才轮到它生效）----
  let cutsFile = null
  if (args.emitCuts || args.emitSrt) {
    const PAD = 0.10
    const picked = blocks
      .map((b) => ({ block: b, take: takes.find((t) => t.id === b.pick) }))
      .filter((x) => x.take)
      .sort((a, b) => a.take.start - b.take.start)

    const ranges = []
    const removedOut = []
    const cues = []
    let outAcc = 0
    const pauseCount = { comma: 0, period: 0, para: 0, splice: 0, none: 0 }
    const env = args.source ? loadEnvelope(path.resolve(args.source)) : null

    for (const { block, take } of picked) {
      const content = take.words.filter((w) => !FILLERS.has(w.text))
      if (!content.length) continue
      // 选中的这一遍里也可能藏着中句犹豫和该按标点分配的停顿——和 jianqi 走同一套规则
      const built = computeRanges(content, { duration: args.duration || null, pad: PAD })
      let subs = built.ranges
      for (const k of Object.keys(pauseCount)) pauseCount[k] += built.stats.pauseCount?.[k] || 0
      if (env) {
        subs = refineRanges(subs, {
          envelope: env, lead: PAD, tail: PAD + 0.02, duration: args.duration || null,
        })
      }
      for (const r of subs) {
        const ws = content.filter((w) => (w.start + w.end) / 2 >= r.start && (w.start + w.end) / 2 <= r.end)
        if (!ws.length) continue
        const len = r.end - r.start
        ranges.push({ start: Number(r.start.toFixed(3)), end: Number(r.end.toFixed(3)) })
        // 字幕与切点同源：改切点必须同时重建字幕，否则时间码会整体错位
        cues.push({
          start: Number(outAcc.toFixed(3)),
          end: Number((outAcc + len).toFixed(3)),
          text: ws.map((w) => w.text).join(''),
        })
        outAcc += len
      }

      // 没选中的遍 → 记为删除，交付说明里能看见「为什么少了这几段」
      for (const c of block.candidates) {
        if (c.takeId === block.pick) continue
        removedOut.push({ start: c.start, end: c.end, text: c.text, reason: `未选中的遍(块${block.id})` })
      }
      // 选中遍里被删掉的东西（语气词 / 重复 / 疑似语气词）
      for (const w of take.words) {
        if (!FILLERS.has(w.text)) continue
        removedOut.push({ start: w.start, end: w.end, text: w.text, reason: '语气词' })
      }
      for (const rm of built.removed) {
        removedOut.push({ start: rm.start, end: rm.end, text: rm.text, reason: rm.reason })
      }
    }

    const duration = args.duration || Math.max(...words.map((w) => w.end)) + 0.5
    const newDuration = ranges.reduce((n, r) => n + (r.end - r.start), 0)

    if (args.emitCuts) {
      const target = path.resolve(args.emitCuts)
      fs.writeFileSync(target, JSON.stringify({
        input: path.basename(asrFile),
        originalDuration: Number(duration.toFixed(3)),
        newDuration: Number(newDuration.toFixed(3)),
        removedRatio: Number((1 - newDuration / duration).toFixed(4)),
        ranges, removed: removedOut,
        transcript: picked.map((x) => x.take.text).join(''),
        pauses: pauseCount,
        source: 'takes.mjs',
      }, null, 2), 'utf8')
      cutsFile = target
      console.log(`切点 → ${target}（${ranges.length} 段，${newDuration.toFixed(2)}s / 源 ${duration.toFixed(2)}s）`)
    }

    if (args.emitSrt) {
      const srt = cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}`).join('\n\n') + '\n'
      const target = path.resolve(args.emitSrt)
      fs.writeFileSync(target, srt, 'utf8')
      console.log(`字幕 → ${target}（${cues.length} 条）`)
    }
  }

  const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`
  console.log(`共 ${takes.length} 遍 / ${blocks.length} 块（多遍 ${multi.length} 块）`)
  for (const b of multi) {
    console.log(`\n[块 ${b.id}] ${b.repeat} 遍 → 推荐第 ${b.pick} 遍`)
    for (const c of b.candidates) {
      const mark = c.takeId === b.pick ? '✓' : ' '
      const why = c.reasons.length ? ` · ${c.reasons.join('、')}` : ''
      console.log(`  ${mark} 第${c.takeId}遍 ${fmt(c.start)}-${fmt(c.end)} 得分 ${c.total.toFixed(2)}`
        + ` 置信${c.signals.conf.toFixed(2)} 口癖${c.fillers} 语速${c.rate}${why}`)
      console.log(`      「${c.text}」`)
    }
  }
  if (single.length) {
    console.log(`\n单遍句 ${single.length} 块（不参与挑选）：`)
    for (const b of single.slice(0, 8)) console.log(`  ${fmt(b.candidates[0].start)} 「${b.text}」`)
    if (single.length > 8) console.log(`  …另有 ${single.length - 8} 块`)
  }
  console.log(`\nblocks.json → ${outFile}`)
}

try { main() } catch (e) { console.error('ERROR', e.message); process.exit(1) }
