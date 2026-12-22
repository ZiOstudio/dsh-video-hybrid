#!/usr/bin/env node
// test-anim-kit.mjs —— v1.11 讲解动画独立技能/落位工具离线回归（不连 ChatCut，不写仓库外持久文件）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skill = path.join(root, 'skills', 'chatcut-explainer-anim')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-anim-test-'))
let pass = 0, fail = 0
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log('PASS', name) } else { fail++; console.error('FAIL', name, extra) } }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const read = (f) => fs.readFileSync(f, 'utf8')
try {
  const version = read(path.join(root, 'VERSION')).trim()
  ok(version === '1.11.0', 'VERSION 1.11.0')
  ok(JSON.parse(read(path.join(root, 'requirements', 'hardware.json'))).version === version, 'hardware.json 版本同步')
  for (const rel of ['SKILL.md', 'README.md', 'LICENSE', 'scripts/anim-insert.mjs', 'scripts/chatcut-mcp.mjs', 'scripts/chatcut-paginate.mjs', 'library/concept-ready.html', 'library/concept-trial.html', 'library/concept-fear.html', 'library/concept-three-start.html', 'references/ATTRIBUTION.md']) ok(fs.existsSync(path.join(skill, rel)), '技能包成员 ' + rel)
  ok(sha(path.join(root, 'tools/video/anim-insert.mjs')) === sha(path.join(skill, 'scripts/anim-insert.mjs')), 'tools 与技能 scripts/anim-insert.mjs 同源一致')
  for (const name of ['chatcut-mcp.mjs', 'chatcut-paginate.mjs']) ok(sha(path.join(root, 'tools/video', name)) === sha(path.join(skill, 'scripts', name)), '技能 scripts/' + name + ' 与 tools 一致')
  const skillText = read(path.join(skill, 'SKILL.md'))
  ok(/^---\nname: chatcut-explainer-anim\ndescription:/m.test(skillText), 'SKILL frontmatter 可发现')
  ok(skillText.replace(/\{\{VERSION\}\}/g, '').match(/\{\{[A-Z_]+\}\}/) === null, 'SKILL 无意外未替换占位符')
  ok(skillText.includes('{{VERSION}}'), 'SKILL 带 VERSION 占位符供安装/打包替换')
  ok(skillText.includes('不是') && skillText.includes('大字卡') && skillText.includes('anim-insert.mjs') && skillText.includes('hideCaptions'), 'SKILL 包含核心红线/工具/字幕说明')
  ok(read(path.join(skill, 'LICENSE')).includes('MIT License'), '自包含 MIT LICENSE')
  ok(read(path.join(root, 'skills/video-hybrid/SKILL.md')).includes('chatcut-explainer-anim'), 'video-hybrid SKILL 引用配套技能')
  const installer = read(path.join(root, 'scripts/install.ps1'))
  ok(installer.includes("'chatcut-explainer-anim'") && installer.includes('Install-AnimSkillCopy') && installer.includes("'1.11.0'"), 'installer 安装配套技能 + 版本 fallback')
  ok(read(path.join(root, 'tools/video/hybrid.mjs')).includes("'animations-state.json'"), 'hybrid verify 接入动画回执检查')
  // 隐私/私有路径泄漏扫描：分享包不应含本机用户路径/素材
  const forbidden = [/D:\\Backup/i, /E:\\DeepSeekHarness/i, /G:\\/i, /C:\\Users\\Administrator/i, /老[a-zA-Z]/i]
  for (const rel of ['SKILL.md', 'README.md', 'scripts/anim-insert.mjs', 'scripts/chatcut-mcp.mjs', 'scripts/chatcut-paginate.mjs', 'references/ATTRIBUTION.md']) {
    const t = read(path.join(skill, rel)); const hits = forbidden.filter((re) => re.test(t)); ok(hits.length === 0, '无私有路径 ' + rel, hits.map(String))
  }
  for (const rel of ['scripts/anim-insert.mjs', 'scripts/chatcut-mcp.mjs', 'scripts/chatcut-paginate.mjs']) {
    const c = spawnSync(process.execPath, ['--check', path.join(skill, rel)], { encoding: 'utf8' }); ok(c.status === 0, 'node --check ' + rel, c.stderr)
  }
  // 独立使用（没有 chatcut-build.json）: plan.chatcut 元信息 -> --dry-run
  const work = path.join(tmp, 'work'); fs.mkdirSync(work)
  const html = path.join(skill, 'library', 'concept-fear.html').replace(/\\/g, '/')
  const plan = { version: 1, hideCaptions: true, chatcut: { projectId: '00000000-fixture-project', timelineId: '11111111-fixture-timeline', fps: 29.97, width: 1088, height: 1920, totalFrames: 10279 }, covers: [{ id: 'c3', label: 'fixture', html, startFrame: 4892, durationFrames: 240 }] }
  fs.writeFileSync(path.join(work, 'animations.json'), JSON.stringify(plan, null, 2))
  const dry = spawnSync(process.execPath, [path.join(skill, 'scripts/anim-insert.mjs'), 'apply', '--work', work, '--dry-run'], { encoding: 'utf8' })
  let dryJ = null; try { dryJ = JSON.parse(dry.stdout) } catch {}
  ok(dry.status === 0 && dryJ?.ok === true && dryJ?.dryRun === true && dryJ?.projectId === plan.chatcut.projectId && dryJ?.covers?.[0]?.startFrame === 4892 && dryJ?.covers?.[0]?.durationFrames === 240, '独立模式无 build 文件 --dry-run 计算帧位', (dry.stderr || '') + (dry.stdout || '').slice(0, 300))
  ok(!fs.existsSync(path.join(work, 'animations-state.json')), 'dry-run 不写 state')
  // 写入合成的 state（不连 ChatCut），验证 check 离线读取也可工作
  const st = { version: 1, projectId: plan.chatcut.projectId, timelineId: plan.chatcut.timelineId, fps: 29.97, width: 1088, height: 1920, totalFrames: 10279, trackId: 'fixture-track', covers: [{ id: 'c3', label: 'fixture', html, assetId: 'fixture-asset', itemId: '12345678-1234-4321-8888-1234567890ab', trackId: 'fixture-track', startFrame: 4892, endFrame: 5132, durationFrames: 240 }], captions: { hidden: [] }, creditsBefore: 3, creditsAfter: 3 }
  fs.writeFileSync(path.join(work, 'animations-state.json'), JSON.stringify(st))
  const chk = spawnSync(process.execPath, [path.join(skill, 'scripts/anim-insert.mjs'), 'check', '--work', work], { encoding: 'utf8' })
  let chkJ = null; try { chkJ = JSON.parse(chk.stdout) } catch {}
  ok(chk.status === 0 && chkJ?.ok === true && chkJ?.check === 'state', '独立模式 check state', (chk.stderr || '') + (chk.stdout || '').slice(0, 300))
  // 负向：区间越界应拒绝 apply
  const bad = path.join(tmp, 'bad'); fs.mkdirSync(bad); fs.writeFileSync(path.join(bad, 'animations.json'), JSON.stringify({ ...plan, covers: [{ ...plan.covers[0], startFrame: 10200, durationFrames: 240 }] }))
  const badR = spawnSync(process.execPath, [path.join(skill, 'scripts/anim-insert.mjs'), 'apply', '--work', bad, '--dry-run'], { encoding: 'utf8' })
  ok(badR.status !== 0 && /超出时间线/.test(badR.stderr || ''), '越界计划被拒')
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
