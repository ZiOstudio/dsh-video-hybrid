#!/usr/bin/env node
/**
 * chatcut-paginate.mjs —— ChatCut read_captions 分页兼容读取
 *
 * [INPUT]  已初始化 cc（chatcut-mcp.mjs）；{projectId,timelineId,pageSize=100,maxPages=50}。
 * [OUTPUT]  {cards, page, pages, total, revision, captionsItemId}（全部卡片，按 id 去重）。
 * [POS]     chatcut-bridge.mjs build 的字幕回读；旧版一次返回全部、新版默认 50/最多 100 且带 page.nextOffset。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import { extractJson } from './chatcut-mcp.mjs'

export async function readAllCaptions(cc, { projectId, timelineId, pageSize = 100, maxPages = 50 } = {}) {
  if (!projectId || !timelineId) throw new Error('readAllCaptions 缺 projectId/timelineId')
  const cards = []
  const seen = new Set()
  let offset = 0
  let pages = 0
  let lastPage = null
  let revision = null
  let captionsItemId = null

  for (let guard = 0; guard < maxPages; guard++) {
    const res = await cc.call('read_captions', { projectId, timelineId, offset, limit: pageSize }, 30000)
    const j = extractJson(res) || {}
    const batch = Array.isArray(j.cards) ? j.cards : []
    let added = 0
    for (const c of batch) {
      const key = c?.id ?? c?.cardId ?? `${c?.trackId || ''}|${c?.start ?? ''}|${c?.end ?? ''}|${c?.text || ''}`
      if (!seen.has(key)) { seen.add(key); cards.push(c); added++ }
    }
    if (!revision && j.revision) revision = j.revision
    if (!captionsItemId && j.captionsItemId) captionsItemId = j.captionsItemId
    lastPage = j.page || null
    pages++

    if (lastPage && lastPage.hasMore) {
      // 新版明确分页：按 nextOffset 翻完（不要只读默认第一页 50 条）
      const next = Number(lastPage.nextOffset ?? (offset + batch.length))
      if (!Number.isFinite(next) || next <= offset) {
        throw new Error(`ChatCut read_captions 分页游标异常：offset=${offset} nextOffset=${lastPage.nextOffset}`)
      }
      offset = next
      continue
    }
    if (lastPage) break // 新版 page 明确没有更多
    // 旧版没有 page 元数据：若返回满页且确实有新卡，最多再探一页；忽略 offset 的旧版下一轮无新卡就停
    if (batch.length < pageSize || added === 0) break
    offset += batch.length
  }
  return {
    cards, pages, page: lastPage,
    total: Number.isFinite(Number(lastPage?.total)) ? Number(lastPage.total) : cards.length,
    revision, captionsItemId,
  }
}
