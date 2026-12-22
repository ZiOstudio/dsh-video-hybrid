#!/usr/bin/env node
/**
 * chatcut-compat.mjs —— ChatCut Desktop / 本地 MCP 的兼容性探测与判定
 *
 * [INPUT]  已初始化的 createChatCut 客户端；可选 launcherPath；只读调用 tools/list、read_billing、list_projects（0 积分）。
 * [OUTPUT]  compatibility 对象：verdict = tested / untested-version / incompatible、版本、缺失工具、只读探针结果、建议。
 * [POS]     tools/video/chatcut-bridge.mjs 与 doctor.mjs 共用；CHATCUT 更新后先在这里发现契约变化，不修改 ChatCut 本体。
 * [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractJson } from './chatcut-mcp.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const COMPAT = JSON.parse(fs.readFileSync(path.join(HERE, 'chatcut-compat.json'), 'utf8'))

export function defaultLauncherPath() {
  return process.env.CHATCUT_MCP_CMD || path.join(process.env.APPDATA || '', 'ChatCut', 'chatcut-mcp.cmd')
}

/** 启动器是 ChatCut 自己生成的；从里面读应用版本与 app 路径（不执行它，不改它）。 */
export function getLauncherInfo(launcherPath = defaultLauncherPath()) {
  let text = ''
  try { text = fs.readFileSync(launcherPath, 'utf8') } catch {}
  const grab = (re) => { const m = text.match(re); return m ? m[1].trim() : null }
  return {
    launcherPath,
    exists: Boolean(text),
    appVersion: grab(/CHATCUT_MCP_APP_VERSION=([^\r\n"]+)/),
    desktopExePath: grab(/CHATCUT_MCP_DESKTOP_EXE_PATH=([^\r\n"]+)/),
  }
}

export function compareVersions(a, b) {
  if (!a || !b) return 'unknown'
  const pa = String(a).split('.').map((x) => parseInt(x, 10))
  const pb = String(b).split('.').map((x) => parseInt(x, 10))
  if (pa.some(Number.isNaN) || pb.some(Number.isNaN)) return a === b ? 'same' : 'unknown'
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0
    if (x !== y) return x > y ? 'newer' : 'older'
  }
  return 'same'
}

export function compatSummary(c) {
  if (!c) return null
  return {
    verdict: c.verdict,
    compatible: c.compatible,
    appVersion: c.current.appVersion,
    appVersionRelation: c.current.appVersionRelation,
    mcpServerVersion: c.current.mcpServerVersion,
    mcpServerVersionRelation: c.current.mcpServerVersionRelation,
    testedAppVersion: c.tested.appVersion,
    testedMcpServerVersion: c.tested.mcpServerVersion,
    toolCount: c.current.toolCount,
    missingTools: c.missingTools,
    probes: c.probes,
  }
}

/**
 * 只读体检：只 tools/list + read_billing + list_projects，不建项目、不上传、不导出。
 * - tested：版本与探针都匹配实测记录
 * - untested-version：版本变了，但必需工具与只读探针全部通过 → 警告但可继续
 * - incompatible：缺必需工具或探针失败 → 在任何写入前停手
 */
export async function inspectChatCut(cc, { launcherPath = defaultLauncherPath(), probes = true } = {}) {
  const info = getLauncherInfo(launcherPath)
  const tools = await cc.tools(20000)
  const names = new Set(tools.map((t) => t.name))
  const missingTools = COMPAT.requiredTools.filter((n) => !names.has(n))
  const probeResults = {}
  if (probes && missingTools.length === 0) {
    try {
      const bill = extractJson(await cc.call('read_billing', {}, 12000))
      const ok = Boolean(bill && typeof bill === 'object' && Number.isFinite(Number(bill.availableCredits)) && 'availableCredits' in bill)
      probeResults.read_billing = { ok, detail: ok ? `availableCredits=${bill.availableCredits}` : '没有返回数值 availableCredits（积分核对契约变了）' }
    } catch (e) { probeResults.read_billing = { ok: false, detail: String(e.message || e).slice(0, 300) } }
    try {
      const proj = extractJson(await cc.call('list_projects', {}, 12000))
      const ok = Boolean(proj && typeof proj === 'object' && Array.isArray(proj.projects))
      probeResults.list_projects = { ok, detail: ok ? `projects=${proj.projects.length}` : '没有返回 projects 数组（只读接口形状变了）' }
    } catch (e) { probeResults.list_projects = { ok: false, detail: String(e.message || e).slice(0, 300) } }
  } else if (probes) {
    for (const p of COMPAT.readOnlyProbes) probeResults[p.name] = { ok: false, detail: '必需工具缺失，未执行探针' }
  }
  const failedProbes = Object.entries(probeResults).filter(([, v]) => !v.ok).map(([k]) => k)
  const appVersion = info.appVersion || null
  const mcpServerVersion = cc.serverInfo?.version || null
  const appRelation = compareVersions(appVersion, COMPAT.testedAppVersion)
  const mcpRelation = compareVersions(mcpServerVersion, COMPAT.testedMcpServerVersion)
  let verdict = 'tested'
  if (missingTools.length > 0 || failedProbes.length > 0) verdict = 'incompatible'
  else if (appRelation !== 'same' || mcpRelation !== 'same') verdict = 'untested-version'
  const compatible = verdict !== 'incompatible'
  const summary = {
    verdict, compatible,
    tested: {
      at: COMPAT.testedAt, appVersion: COMPAT.testedAppVersion,
      mcpServerVersion: COMPAT.testedMcpServerVersion, toolCount: COMPAT.testedToolCount,
    },
    current: {
      appVersion, appVersionRelation: appRelation,
      mcpServerVersion, mcpServerVersionRelation: mcpRelation,
      toolCount: tools.length, launcher: info,
    },
    missingTools, probes: probeResults, failedProbes,
    message: verdict === 'tested'
      ? `ChatCut ${appVersion} / MCP ${mcpServerVersion} 与实测记录一致`
      : verdict === 'untested-version'
        ? `ChatCut 版本有变化（当前 app=${appVersion || '未知'} / MCP=${mcpServerVersion || '未知'}；实测 ${COMPAT.testedAppVersion} / ${COMPAT.testedMcpServerVersion}）。必需工具与只读探针都通过，可以继续，但属于未实测组合`
        : `ChatCut 契约检查未通过：${missingTools.length ? `缺工具 ${missingTools.join(', ')}` : ''}${missingTools.length && failedProbes.length ? '；' : ''}${failedProbes.length ? `探针失败 ${failedProbes.join(', ')}` : ''}。已在写入前停止`,
  }
  return summary
}

/** 给 bridge 写结果文件用的紧凑块。 */
export function compatEvidence(c) {
  return {
    compat: c.verdict,
    appVersion: c.current.appVersion,
    mcpServerVersion: c.current.mcpServerVersion,
    testedAppVersion: c.tested.appVersion,
    testedMcpServerVersion: c.tested.mcpServerVersion,
    checks: c.message,
  }
}
