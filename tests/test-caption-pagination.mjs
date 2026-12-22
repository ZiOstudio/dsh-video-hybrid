// 离线测试：read_captions 旧版全量/新版分页（0.12.27 默认50、最多100）与异常游标
// 运行：node tests/test-caption-pagination.mjs
import assert from 'node:assert/strict'
import { readAllCaptions } from '../tools/video/chatcut-paginate.mjs'

const makeCards = (n) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, start: i * 10, end: i * 10 + 9, text: `字幕${i}` }))

// 1) 新版 ChatCut 0.12.27：请求 limit=100 仍每次只给 50？这里模拟每页 50、最后 39；必须按 nextOffset 翻完并去重
{
  const all = makeCards(139)
  const offsets = []
  const cc = {
    async call(method, args) {
      assert.equal(method, 'read_captions')
      offsets.push(args.offset)
      const end = Math.min(args.offset + 50, all.length)
      const batch = all.slice(args.offset, end)
      return { structuredContent: {
        captionsItemId: 'item1', revision: 'rev1', cards: batch,
        page: { offset: args.offset, limit: 50, returned: batch.length, total: all.length, hasMore: end < all.length, nextOffset: end < all.length ? end : null },
      } }
    },
  }
  const r = await readAllCaptions(cc, { projectId: 'p', timelineId: 't' })
  assert.deepEqual(offsets, [0, 50, 100])
  assert.equal(r.cards.length, 139)
  assert.equal(r.total, 139)
  assert.equal(r.pages, 3)
  assert.equal(r.cards[138].id, 'c138')
}

// 2) 旧版一次全量返回、无 page 元数据，且忽略 limit/offset；不能死循环或重复追加
{
  const all = makeCards(139)
  let calls = 0
  const cc = { async call(method, args) { calls++; assert.equal(method, 'read_captions'); return { structuredContent: { cards: all } } } }
  const r = await readAllCaptions(cc, { projectId: 'p', timelineId: 't' })
  assert.equal(r.cards.length, 139)
  assert.equal(calls, 2) // 第一次满页后探一次，重复无新卡即停
  assert.equal(r.total, 139)
}

// 3) 游标不前进必须报错，不能无限循环
{
  const cc = { async call() { return { structuredContent: { cards: makeCards(50), page: { offset: 0, hasMore: true, nextOffset: 0, total: 100 } } } } }
  await assert.rejects(() => readAllCaptions(cc, { projectId: 'p', timelineId: 't' }), /分页游标异常/)
}

// 4) 缺 projectId/timelineId 明确报错
await assert.rejects(() => readAllCaptions({}, {}), /缺 projectId\/timelineId/)

console.log('test-caption-pagination PASS: 0.12.27 50+50+39 pagination, legacy full-page dedupe, stuck cursor rejected')
