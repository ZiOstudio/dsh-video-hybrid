# chatcut-explainer-anim · 给别人用的独立分享包

这是 `video-hybrid` 的配套独立技能：**只负责给已有口播项目加概念讲解动画**。不用安装整套 video-hybrid 也能用；装了 v1.11.0+ 的 video-hybrid 则已经自动装好这个技能，并默认每片启用。

## 它会让 Agent 做什么

你给 Agent 一条带项目信息的口播（或一个 video-hybrid 工作目录）并说“加讲解动画”，它会：

1. 看完整口播字幕/文稿/字级时间，挑 3–4 个值得“演出来”的概念点；
2. 写生动活泼的纯 SVG/CSS/JS 火柴人概念动画（奶油纸底＋墨线＋黄围巾，不是大字卡），自己抽帧修动作；
3. 用 `anim-insert.mjs` 把动画经 ChatCut 本地 MCP 推到 V2「讲解动画」轨，精确到帧/口播词；隐藏盖住动画的字幕，其余字幕保留；
4. 回读时间线/字幕并原生预览抽帧，确认 0 积分消耗后把项目交回你在 ChatCut 看片和包装。

它不改原片、不动原声、不调用任何 AI 生成或云导出。ChatCut 本地渲染/本地导出不扣点数；花的是你自己的 Agent 模型 token。

## 安装

### 方式 A：只拿独立 zip（推荐发给朋友）

在 Releases 下载 **`chatcut-explainer-anim-v1.11.0.zip`**，解压到你的 Agent 的 skills 目录，使目录长这样：

```text
<skills-root>/
  chatcut-explainer-anim/
    SKILL.md
    README.md
    LICENSE
    scripts/   （anim-insert.mjs、chatcut-mcp.mjs、chatcut-paginate.mjs）
    library/   （四份已验收的 SVG 动画母版 HTML）
    references/
```

常见 skills 根目录：

- 通用（DSH / Codex / Cursor / Copilot / Gemini CLI / OpenCode 等）：`%USERPROFILE%\.agents\skills\`
- Claude Code：`%USERPROFILE%\.claude\skills\`
- WorkBuddy：`%USERPROFILE%\.workbuddy\skills\`

一行 PowerShell 解压示例（zip 内顶层就是 `chatcut-explainer-anim`）：

```powershell
Expand-Archive -LiteralPath "$env:USERPROFILE\Downloads\chatcut-explainer-anim-v1.11.0.zip" -DestinationPath "$env:USERPROFILE\.agents\skills" -Force
Test-Path "$env:USERPROFILE\.agents\skills\chatcut-explainer-anim\SKILL.md"  # True
```

然后重启/新开一个 Agent 会话让它加载新技能。也可以不安装，直接把解压后的文件夹路径告诉 Agent：“读这个 SKILL.md 并按它做”。

### 方式 B：装整套 v1.11.0 的 video-hybrid

装完整仓库的安装器会自动在对应 skills 目录装 `video-hybrid` **和** `chatcut-explainer-anim` 两份技能。之后按 video-hybrid 默认流程，讲解动画默认开启，无需每次交代。

## 别人需要准备什么

1. **Windows 10/11 x64**（当前仅支持 Windows；本技能依赖 ChatCut Desktop）。
2. **ChatCut Desktop** 已安装、注册/登录免费账号，并且至少启动过一次生成 `%APPDATA%\ChatCut\chatcut-mcp.cmd`。用的时候 Desktop 要开着；需要关闭时先完成落位。
3. 一个能读写本机、运行 Node/PowerShell 的本地 Agent。它需要支持 `SKILL.md` 技能，或者你明确让它先读本技能文件。纯网页聊天机器人不行。
4. **Node.js**（内置客户端/落位脚本无 npm 依赖）。
5. 可选：Google Chrome（推荐，本地抽帧自检 MG 动画）；`ffmpeg`/`ffprobe`（导出后抽帧/音量复核）。

**独立使用需要已有 ChatCut 口播项目和字幕/时间戳**：本包不包含听写、剪气口、字幕校对、归档流水线。如果对方是还没剪的原素材，让他装整套 `video-hybrid` v1.11.0+，或先把原片/字幕摆进 ChatCut 主台项目再说。

## 使用（在别人电脑上）

完整 `video-hybrid` 流程中：Agent 会在第 5 步送进 ChatCut 后自动做 5b，你只在第 4 步校字幕、第 6 步在 ChatCut 看片/包装。不想做动画时说“这条不要讲解动画”即可。

独立使用时，给 Agent 项目的口播、字幕或工作目录，直接说：

> 给这条口播加讲解动画。先用 `chatcut-explainer-anim`，做完插进我的 ChatCut 项目让我看。

Agent 必须先读 `SKILL.md` 全文并遵守：ChatCut Desktop 本地 MCP、0 积分、只做全屏不透明概念动画、不碰原声、全部检查通过才交回。若对方 Agent 不会自动发现技能，把 `SKILL.md` 的路径丢给它，让它完整读完后按步骤执行即可。

## 重要边界（别过度承诺）

- **“一句话”是触发方式，不是保证一次零修改。** 每段新概念由 AI 现场写动画、反复抽帧修；模型能力、审美、Chrome 是否可用、ChatCut 版本都会影响一次成型率。要预留一轮看片反馈。母版越接近新概念越省事。
- **四份母版是参考代码，不是模板填空。** 它们已经固定了 `timeSeconds` 动作与台词，直接复用就是旧动画；新概念必须复制出来重新编排道具/表情/时间。未来换 Q 版真人头像也要另做角色 rig。
- **不包含 AI 生成视频/配音/TTS/音乐，不扣 ChatCut 积分，不需要 Playwright 或 iart 渲染器。** 动画是代码手绘矢量，ChatCut 原生 MG 渲染。
- **首次真实全片验收环境**：ChatCut Desktop 0.12.27 / MCP 0.2.0，Free 账号 3 积分全程 3→3，Windows。其他版本先跑一次 `anim-insert.mjs help` 和 `--dry-run`，小样确认。
- **隐私**：源 HTML/字幕只在本机传给 ChatCut 本地 MCP；脚本不包含遥测、不上传任何内容到外部。不要发给不信任的人含隐私的视频/字幕/字幕截图。
- 外部用户没有 `video-hybrid` 也要自己处理合法使用权：只对本人有权使用的素材、音乐和声音操作。

## 许可与致谢

MIT，见 `LICENSE`。方法灵感来自开源 [iart-ai/motion-skills](https://github.com/iart-ai/motion-skills)（MIT）的 `talking-head-b-roll` / `animation-principles` / `motion-art-direction` / `javascript-animation` 等；本包代码与母版 SVG 动画为原创 ChatCut 原生实现，未捆绑上游需 Playwright 的渲染器。详见 `references/ATTRIBUTION.md`。
