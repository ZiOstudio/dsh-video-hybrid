# 剪辑工作区 — 给所有 Agent 的规则（DSH / Codex / Claude Code / WorkBuddy / 其他）

> 这是 video-hybrid 安装器生成的专用剪辑工作区。工具和归档目录都在本机；不管你的宿主是什么，这个工作区的剪辑任务都按同一套规则走。不要改技能正文，除非用户要求。

## 硬入口（先读这一条）

- **用户给出视频文件/路径，并要求剪一下、剪辑、处理这条素材、加字幕、剪气口、出片、做成片、改一版：第一步先加载 `video-hybrid` 技能全文，按其中命令与顺序执行。** 不凭记忆手改，不先手工剪了再说。**如果你的宿主不能自动加载技能，就直接读 `{{SKILL_FILE}}` 全文；这份规则同样有效。**
- **本工作区剪辑任务只走 `video-hybrid` 一个入口。** 只准用 `{{TOOLS_DIR}}` 里的官方脚本；禁止手写 ffmpeg/ffprobe 裁切、拼接、烧字幕、转码成片或一次性脚本；禁止用外部剪辑工具替代主流程。唯一例外：双机位剪映对齐兜底；断网/ChatCut 登录不了/紧急时用本地 `hybrid.mjs full`。
- **交付前必须过门禁**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" verify --work "<工作目录>"` 拿到 `"ok": true`。`chatcut-bridge.mjs finish` 末尾会自动跑 verify 并以非零退出拦住未过版本；没过不许说“剪完了/交付完成”，不许只交手搓 mp4。
- **正常 ChatCut 主台**：`route=chatcut-main`、`exportSource=chatcut-local-export`、有 `exportTaskId`；`--out` 手动成片是 `manual-out`，默认不通过，只有用户确认手动从 ChatCut 导出的才加 `verify --allow-manual-export` 并在交付写明“手动导出”。
- **本地 `full` 只是兜底**：必须加 `--allow-fallback` 验收并在交付写明兜底原因。
- **交付必须报**：verify 结果（ok / route / version / archiveStatus）、版本号、成片路径（工作目录 `final-vN.mp4` + 归档 `{{ARCHIVE_ROOT}}\成品\<片名>\<片名>-vN.mp4` 或“归档待同步”）、交付说明路径、时长、体积、字幕条数、这一版改了什么。

## 固定口径

- 先用 `hybrid.mjs prepare --title <片名> --work <工作目录> --material <本地素材目录> --input <原片> [--input <第二路>] [--script <口播稿.md>]`：原片拷本地 `素材/<片名>/` 工作副本并备份到 `{{ARCHIVE_ROOT}}\视频原素材\<片名>\`。
- 本地听写默认 Qwen3-ASR-1.7B + ForcedAligner-0.6B：显卡可用就加速，不可用自动退回 CPU。**字幕必须人校一遍**才进 ChatCut。
- ChatCut 免费层默认主台：`build` 进 ChatCut → 用户/我经本地 MCP 调字幕样式、切点、小窗、音乐 → `finish` 本地导出（默认 1080p）。**禁用内置 ChatCut Agent、AI 生成、云导出、4K/8K、透明 ProRes、X 连接器、ChatCut 转录**；积分应保持不变。
- 禁止手写 ffmpeg 成片；`video-hybrid` 技能正文见 `%USERPROFILE%\.agents\skills\video-hybrid\SKILL.md`。
- 改用户的 OBS/剪映/ChatCut 设置前先问，动前备份。
- 改技能/工具属于维护工作：不要在本工作区手工改 `{{TOOLS_DIR}}` 或技能文件；要修就回 GitHub 仓库或先问用户。
