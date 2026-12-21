// 维护者离线单测：不需要模型/ffmpeg，验证纯 Node 听写适配器和配置层。
// 运行：node tests/test-adapter.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'

const here = path.dirname(fileURLToPath(import.meta.url))
const kit = path.resolve(here, '..')
const { charsToWhisper } = await import(new URL('../tools/video/qwen-video-asr.mjs', import.meta.url))

const items = [
  { text: '你', start: 0, end: 0.15 }, { text: '好', start: 0.15, end: 0.3 }, { text: '，', start: 0.3, end: 0.31 },
  { text: 'A', start: 0.5, end: 0.55 }, { text: 'I', start: 0.55, end: 0.65 }, { text: '嗯', start: 0.8, end: 0.95 },
  { text: '今', start: 1, end: 1.1 }, { text: '天', start: 1.1, end: 1.2 }, { text: '测', start: 1.2, end: 1.3 }, { text: '试', start: 1.3, end: 1.4 }, { text: '。', start: 1.4, end: 1.41 },
  { text: '多', start: 2, end: 2.1 }, { text: '多', start: 2.1, end: 2.2 }, { text: '少', start: 2.2, end: 2.3 }, { text: '少', start: 2.3, end: 2.4 },
]
const out = charsToWhisper(items)
assert.equal(out.engine, 'qwen3-asr-1.7b')
assert.equal(out.text, '你好，AI嗯今天测试。多多少少')
assert.equal(out.segments.length, 2)
assert.deepEqual(out.segments[0].words.map((w) => w.word), ['你好，', 'AI', '嗯', '今天测', '试。'])
assert.deepEqual(out.segments[1].words.map((w) => w.word), ['多多少', '少'])
assert.equal(out.segments[0].end, 1.41)
assert.equal(out.segments[1].start, 2)
// 标点吞进词块、英文合词、语气词独立成块、3字一组（与旧 Python 适配器输出一致）
const cfg = await import(new URL('../tools/video/runtime-config.mjs', import.meta.url))
assert.ok(path.isAbsolute(cfg.KIT_ROOT))
assert.ok(fs.existsSync(cfg.KIT_ROOT))
const example = JSON.parse(fs.readFileSync(path.join(kit, 'requirements', 'hardware.json'), 'utf8'))
assert.equal(example.minimum.ramGB, 16)
assert.equal(example.experimental.ramGB, 8)
console.log('test-adapter PASS: charsToWhisper / runtime-config / requirements/hardware.json')
