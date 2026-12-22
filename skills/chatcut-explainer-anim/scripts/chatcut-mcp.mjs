#!/usr/bin/env node
/**
 * chatcut-mcp.mjs —— ChatCut Desktop 本地 MCP 客户端（stdio JSON-RPC）
 *
 * [INPUT]  无（库）：createChatCut({ clientName, timeoutMs }) → { call, data, close, tools }
 *              CLI：doctor | tools [filter] | tool <name> '<json>'
 * [OUTPUT]  call(name,args) → MCP result 原文；data(name,args) → 解析后的 JSON 数据对象
 * [POS]    tools/video 的 ChatCut 接入底座；被 chatcut-bridge.mjs 复用，不直接改页面/账号
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 *
 * 为什么不用 HTTP：ChatCut Desktop 只在本机开本地 MCP（chatcut-mcp.cmd 拉起的 stdio 服务），
 * 由它操作已登录的 ChatCut Desktop。只调用白名单工具（项目/时间线/字幕/本地导出/只读账单），
 * 绝不调用内置 ChatCut Agent、生成类或付费导出工具。
 */
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

export const CMD_PATH = process.env.CHATCUT_MCP_CMD || path.join(process.env.APPDATA || '', 'ChatCut', 'chatcut-mcp.cmd')

export async function createChatCut(opts = {}) {
  const clientName = opts.clientName || 'dsh-video-hybrid-bridge'
  const defaultTimeout = opts.timeoutMs || 120000
  if (!fs.existsSync(CMD_PATH)) throw new Error(`找不到 ChatCut 本地 MCP 启动器：${CMD_PATH}（先启动/更新 ChatCut Desktop）`)
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'call', CMD_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env },
  })
  let buf = ''
  let nextId = 1
  const pending = new Map()
  let stderrTail = ''
  let closed = false
  const killTree = () => {
    const pid = child.pid
    if (!pid) return
    try { child.stdin.end() } catch {}
    if (process.platform === 'win32') {
      try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch {}
    } else { try { child.kill('SIGKILL') } catch {} }
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (d) => { stderrTail = (stderrTail + d).slice(-4000) })
  child.stdout.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      if (msg.id != null && pending.has(msg.id)) {
        const p = pending.get(msg.id)
        pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) p.reject(new Error(`MCP ${msg.error.code ?? ''}: ${msg.error.message || JSON.stringify(msg.error)}`))
        else p.resolve(msg.result)
      }
    }
  })
  child.on('exit', (code) => {
    closed = true
    for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error(`ChatCut MCP 已退出（code ${code}）：${stderrTail.slice(-600)}`)) }
    pending.clear()
  })
  const write = (obj) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('ChatCut MCP 已退出'))
    child.stdin.write(JSON.stringify(obj) + '\n', (err) => err ? reject(err) : resolve())
  })
  const request = (method, params, timeoutMs = defaultTimeout) => new Promise((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`ChatCut MCP 超时（${method} ${timeoutMs}ms）`)) }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    write({ jsonrpc: '2.0', id, method, params }).catch((e) => { pending.delete(id); clearTimeout(timer); reject(e) })
  })
  // initialize（启动 server 可能要几秒）；超时/失败必须清理整个子进程树，不能让安装体检/桥挂着不退
  const initTimeoutMs = opts.initTimeoutMs || 30000
  let init
  try {
    init = await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: clientName, version: '1.0.0' },
    }, initTimeoutMs)
    await write({ jsonrpc: '2.0', method: 'notifications/initialized' })
  } catch (e) {
    closed = true
    for (const [, p] of pending) { clearTimeout(p.timer); try { p.reject(new Error('ChatCut MCP 初始化失败')) } catch {} }
    pending.clear()
    killTree()
    const stderrHint = stderrTail.trim() ? `；stderr：${stderrTail.trim().slice(-300)}` : ''
    throw new Error(`ChatCut 本地 MCP 初始化失败/超时（${Math.round(initTimeoutMs / 1000)}s）：${e.message}${stderrHint}。若 ChatCut 正在自动更新或正在重启，请等更新结束并重开 Desktop 后再试`)
  }
  const serverInfo = init?.serverInfo || {}

  async function call(name, args = {}, timeoutMs = defaultTimeout) {
    const r = await request('tools/call', { name, arguments: args }, timeoutMs)
    if (r && r.isError) {
      const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n')
      throw new Error(`ChatCut 工具 ${name} 失败：${text.slice(0, 1200)}`)
    }
    return r
  }
  /** 取结构化数据：优先 structuredContent；否则解析 content 里的 text JSON；解析不了返回文本对象 */
  function unwrap(r) {
    if (!r) return null
    if (r.structuredContent !== undefined && r.structuredContent !== null) return r.structuredContent
    const texts = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text)
    if (!texts.length) return r
    const raw = texts.join('\n')
    try { return JSON.parse(raw) } catch { return { text: raw } }
  }
  async function data(name, args = {}, timeoutMs = defaultTimeout) {
    return unwrap(await call(name, args, timeoutMs))
  }
  async function close() {
    if (closed) return
    try { await request('tools/list', {}, 1500).catch(() => {}) } catch {}
    closed = true
    for (const [, p] of pending) { clearTimeout(p.timer); try { p.reject(new Error('ChatCut MCP 已关闭')) } catch {} }
    pending.clear()
    killTree()
    await new Promise((r) => setTimeout(r, 120))
  }
  return {
    serverInfo, call, data, unwrap, close,
    async tools(timeoutMs = defaultTimeout) { const r = await request('tools/list', {}, timeoutMs); return r.tools || [] },
  }
}

/** 文本里尽量抽 JSON；工具输出有时带前缀说明 */
export function extractJson(result) {
  const sc = result?.structuredContent
  if (sc !== undefined && sc !== null) return sc
  const blocks = (result?.content || []).filter((c) => c.type === 'text').map((c) => c.text)
  if (!blocks.length) return result
  // ChatCut 常把工具 JSON 放第一块，后面跟 <memory>/<assets>/<connectors> 等上下文块
  for (const b of blocks) {
    const t = String(b).trim()
    if (!t || t[0] !== '{' && t[0] !== '[') continue
    try { return JSON.parse(t) } catch {}
  }
  const text = blocks.join('\n')
  try { return JSON.parse(text) } catch {}
  const m = text.match(/\{[\s\S]*\}/)
  if (m) { try { return JSON.parse(m[0]) } catch {} }
  return { text }
}

// ---------------- CLI ----------------
const isMain = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase()
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log('用法：node chatcut-mcp.mjs doctor | tools [filter] | tool <name> \'<json>\'')
    process.exit(0)
  }
  const cc = await createChatCut({ clientName: 'chatcut-mcp-cli' })
  try {
    if (cmd === 'doctor') {
      const tools = await cc.tools(30000)
      console.log(JSON.stringify({ ok: true, server: { name: cc.serverInfo?.name, version: cc.serverInfo?.version }, tools: tools.length }, null, 2))
    } else if (cmd === 'tools') {
      const tools = await cc.tools()
      const filter = (rest[0] || '').toLowerCase()
      for (const t of tools) if (!filter || t.name.toLowerCase().includes(filter)) console.log(t.name)
    } else if (cmd === 'tool') {
      const name = rest[0]
      if (!name) throw new Error('缺工具名')
      const args = rest[1] ? JSON.parse(rest[1]) : {}
      const r = await cc.call(name, args)
      const out = extractJson(r)
      console.log(JSON.stringify(out, null, 2))
    } else throw new Error('未知命令 ' + cmd)
  } catch (e) {
    console.error('ERROR: ' + e.message)
    process.exitCode = 1
  } finally { await cc.close() }
}
