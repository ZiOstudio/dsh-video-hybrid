// 离线测试 ChatCut 兼容判定（不启动 ChatCut，不需要账号）
// 运行：node tests/test-chatcut-compat.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { COMPAT, inspectChatCut, compareVersions } from '../tools/video/chatcut-compat.mjs'

const launcherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-compat-test-'))
const launcher = path.join(launcherDir, 'chatcut-mcp.cmd')
const writeLauncher = (version) => fs.writeFileSync(launcher, `set "CHATCUT_MCP_APP_VERSION=${version}"\r\n`, 'utf8')

const tools = [...COMPAT.requiredTools, 'list_projects', 'some_extra_tool'].map((name) => ({ name }))
const fakeCc = (overrides = {}) => ({
  serverInfo: { name: 'chatcut_desktop', version: COMPAT.testedMcpServerVersion },
  async tools() { return tools },
  async call(name) {
    if (name === 'read_billing') return { availableCredits: 3 }
    if (name === 'list_projects') return { total: 0, projects: [] }
    throw new Error('unexpected call ' + name)
  },
  ...overrides,
})

try {
  assert.equal(compareVersions('0.12.24', '0.12.23'), 'newer')
  assert.equal(compareVersions('0.12.23', '0.12.23'), 'same')

  writeLauncher(COMPAT.testedAppVersion)
  const tested = await inspectChatCut(fakeCc(), { launcherPath: launcher })
  assert.equal(tested.verdict, 'tested')
  assert.equal(tested.compatible, true)
  assert.equal(tested.current.toolCount, tools.length)
  assert.deepEqual(tested.missingTools, [])

  writeLauncher('0.13.0')
  const untested = await inspectChatCut(fakeCc(), { launcherPath: launcher })
  assert.equal(untested.verdict, 'untested-version')
  assert.equal(untested.compatible, true)
  assert.equal(untested.current.appVersionRelation, 'newer')

  writeLauncher(COMPAT.testedAppVersion)
  const missing = await inspectChatCut(fakeCc({ async tools() { return tools.filter((t) => t.name !== 'edit_item') } }), { launcherPath: launcher })
  assert.equal(missing.verdict, 'incompatible')
  assert.equal(missing.compatible, false)
  assert.deepEqual(missing.missingTools, ['edit_item'])
  assert.equal(missing.failedProbes.includes('read_billing'), true)

  const billBroken = await inspectChatCut(fakeCc({ async call(name) { return name === 'read_billing' ? { credits: 3 } : { projects: [] } } }), { launcherPath: launcher })
  assert.equal(billBroken.verdict, 'incompatible')
  assert.equal(billBroken.probes.read_billing.ok, false)
  assert.equal(billBroken.probes.list_projects.ok, true)

  const projectsBroken = await inspectChatCut(fakeCc({ async call(name) { return name === 'read_billing' ? { availableCredits: 3 } : { items: [] } } }), { launcherPath: launcher })
  assert.equal(projectsBroken.verdict, 'incompatible')
  assert.equal(projectsBroken.probes.list_projects.ok, false)

  console.log('test-chatcut-compat PASS: tested / untested-version / missing tool / billing & projects shape drift')
} finally {
  fs.rmSync(launcherDir, { recursive: true, force: true })
}
