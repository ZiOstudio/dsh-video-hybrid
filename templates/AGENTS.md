# 剪辑工作区 — 给所有 Agent 的规则（DSH / Codex / Claude Code / WorkBuddy / 其他）

> 这是 video-hybrid 安装器生成的专用剪辑工作区。工具和归档目录都在本机；不管你的宿主是什么，这个工作区的剪辑任务都按同一套规则走。不要改技能正文，除非用户要求。

## 硬入口（先读这一条）

- **用户给出视频文件/路径，并要求剪一下、剪辑、处理这条素材、加字幕、剪气口、出片、做成片、改一版：第一步先加载 `video-hybrid` 技能全文，按其中命令与顺序执行。** 不凭记忆手改，不先手工剪了再说。**如果你的宿主不能自动加载技能，就直接读 `{{SKILL_FILE}}` 全文；这份规则同样有效。**
- **本工作区剪辑任务只走 `video-hybrid` 一个入口。** 只准用 `{{TOOLS_DIR}}` 里的官方脚本；禁止手写 ffmpeg/ffprobe 裁切、拼接、烧字幕、转码成片或一次性脚本；禁止用外部剪辑工具替代主流程。唯一例外：双机位剪映对齐兜底；断网/ChatCut 登录不了/紧急时用本地 `hybrid.mjs full`。
- **交付前必须过门禁**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" verify --work "<工作目录>"` 拿到 `"ok": true`。`chatcut-bridge.mjs finish` 末尾会自动跑 verify 并以非零退出拦住未过版本；没过不许说“剪完了/交付完成”，不许只交手搓 mp4。
- **正常 ChatCut 主台**：`route=chatcut-main`、`exportSource=chatcut-local-export`、有 `exportTaskId`；`--out` 手动成片是 `manual-out`，默认不通过，只有用户确认手动从 ChatCut 导出的才加 `verify --allow-manual-export` 并在交付写明“手动导出”。
- **本地 `full` 只是兜底**：必须加 `--allow-fallback` 验收并在交付写明兜底原因。
- **交付必须报**：verify 结果（ok / route / version / archiveStatus）、版本号、成片路径（工作目录 `final-vN.mp4` + 归档 `{{ARCHIVE_ROOT}}\成品\<片名>\<片名>-vN.mp4` 或“归档待同步”）、交付说明路径、时长、体积、字幕条数、这一版改了什么。

## 默认交互流程（新手完整样式流，2026-12-22 起）

- **开工先报 8 步全流程与 ASCII 进度条**（`[###-----] 3/8`）：`1 接单确认 → 2 原片备份 → 3 听写/切气口/字幕初稿 → 4 校字幕（人） → 5 送进 ChatCut（Agent） → 6 ChatCut 包装（人） → 7 本地导出/说明/归档 → 8 verify 验收`。每完成一步打勾并播报“刚做了什么、下一步轮到谁、是否在等你”，直到本次终点；完整说明见工作区 `新手完整样式流程.md`。
- **默认只停两次**：第 1–3 步自动做完停在第 4 步，等用户说“字幕校好了/改完了”才 `build`；随后自动做第 5 步并明确告知“已送进 ChatCut”，停在第 6 步等用户说“调好了/可以导出”；之后自动做第 7–8 步并回报。不要替用户跳过第 4、6 步默认人工操作。
- **用户给“默认做到第 X 步”＝本次授权终点**：一路做到 X 再停并提示下一步。跨过第 4 步要如实标“字幕由 Agent 代校”；跨过第 6 步若用户未给包装要求/方案，按素净默认版并说明未做额外包装；审美/付费/异常/终点不清仍先停下问。
- **发现模式或操作不对时先停提醒**：例如用户想把原片直接手动拖进 ChatCut、还没说校好/调好就要求继续、默认由用户操作的步骤被改成 Agent 代做但未获授权，先说清当前步骤与约定，再继续。
- **讲解动画插片默认开启（v1.11+，仍 8 步）**：每片默认在**第 5 步内部 5b** 自动做讲解动画（用户不用动手，无需每次开口；只有用户明确说本条不要/素净纯口播才跳过并注明）。先读配套独立技能 `%USERPROFILE%\.agents\skills\chatcut-explainer-anim\SKILL.md`；按它用纯 SVG/CSS/JS 创作全屏不透明概念动画（每段 3–8 秒，别做文字卡），放 `<工作>\animations\`，写 `animations.json`，再执行 `{{TOOLS_DIR}}\anim-insert.mjs apply --work <工作>` 与 `check --work <工作> --render`。动画贴到 V2「讲解动画」轨并隐藏重叠字幕；应用后不要移动/删除源 HTML。默认要动画而 ChatCut 不可用就停下说明，不拿本地 full 冒充；用户裁了切点需重核锚点。

## 固定口径

- 先用 `hybrid.mjs prepare --title <片名> --work <工作目录> --material <本地素材目录> --input <原片> [--input <第二路>] [--script <口播稿.md>]`：原片拷本地 `素材/<片名>/` 工作副本并备份到 `{{ARCHIVE_ROOT}}\视频原素材\<片名>\`。
- 本地听写由 `tools/video/asr` 适配层自动选本机可用引擎：已有千问 / whisper.cpp / faster-whisper 兼容引擎且模型齐全就直接复用；缺任何可用引擎就报错，**绝不回退消耗 ChatCut 转录**。没有现成引擎时安装器按硬件推荐轻量 whisper.cpp（base/small/large-v3-turbo），千问仅已有同款或显式 `-AsrPreset qwen3` 才用/下载；详见 SKILL 的适配层一节。**字幕必须人校一遍**才进 ChatCut。
- ChatCut 免费层默认主台：`build` 进 ChatCut →（默认 5b 讲解动画）→ 用户/我经本地 MCP 调字幕样式、切点、小窗、音乐 → `finish` 本地导出（默认 1080p）。**禁用内置 ChatCut Agent、AI 生成、云导出、4K/8K、透明 ProRes、X 连接器、ChatCut 转录**；积分应保持不变。
- 禁止手写 ffmpeg 成片；`video-hybrid` 技能正文见 `%USERPROFILE%\.agents\skills\video-hybrid\SKILL.md`。
- 改用户的 OBS/剪映/ChatCut 设置前先问，动前备份。
- 改技能/工具属于维护工作：不要在本工作区手工改 `{{TOOLS_DIR}}` 或技能文件；要修就回 GitHub 仓库或先问用户。
