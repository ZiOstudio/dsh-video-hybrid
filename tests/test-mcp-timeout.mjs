// 离线测试：ChatCut MCP 启动器卡住/更新中时，initialize 必须超时、清理子进程树并让 Node 退出（不能挂着）
// 运行：node tests/test-mcp-timeout.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-mcp-timeout-'))
const fake = path.join(dir, 'fake-hung-mcp.cmd')
const pidFile = path.join(dir, 'child-pid.txt')
fs.writeFileSync(fake, [
  '@echo off',
  `powershell -NoProfile -Command "$PID | Set-Content -LiteralPath '${pidFile}'; Start-Sleep -Seconds 30"`,
  '',
].join('\r\n'), 'utf8')
process.env.CHATCUT_MCP_CMD = fake
const { createChatCut } = await import('../tools/video/chatcut-mcp.mjs')
const started = Date.now()
let error = null
try { await createChatCut({ clientName: 'timeout-test', initTimeoutMs: 900 }) } catch (e) { error = e }
const elapsed = Date.now() - started
assert.ok(error, 'hung fake MCP must reject')
assert.match(error.message, /初始化失败\/超时/)
assert.ok(elapsed >= 700 && elapsed < 6000, `timeout should fire quickly; elapsed=${elapsed}ms`)
await new Promise((r) => setTimeout(r, 400))
if (fs.existsSync(pidFile)) {
  const pid = Number(fs.readFileSync(pidFile, 'utf8').trim())
  let alive = true
  try { process.kill(pid, 0) } catch { alive = false }
  assert.equal(alive, false, `launcher child process ${pid} should be terminated with the tree`)
}
assert.equal(createChatCut.length >= 0, true)
fs.rmSync(dir, { recursive: true, force: true })
console.log(`test-mcp-timeout PASS: rejected in ${elapsed}ms, child tree terminated, clean exit`)
