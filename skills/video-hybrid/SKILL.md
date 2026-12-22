---
name: video-hybrid
description: 混合剪辑流水线（Windows 剪辑任务唯一入口，交付前必须 verify 过关；默认走 ChatCut 免费层主台：本地 jianqi 自动选本机可用听写引擎（默认 Qwen3-ASR-1.7B；已有兼容的 whisper.cpp/faster-whisper 则复用，缺引擎报错不碰 ChatCut 转录）听写/标点切点并生成 subs-draft.srt → 本地校字幕 → build 送进 ChatCut → ChatCut 剪辑、字幕样式、模板动效、音乐音效、双机位同步 → ChatCut Desktop 本地导出 1080p → finish 自动 verify → 交付说明 + 按片名成品归档，归档不覆盖旧版本；ChatCut 点数零消耗；禁止手写 ffmpeg/剪映/其他 skill 绕过）。用户说「剪一下 / 剪辑一下 / 粗剪一下 / 帮我剪 / 剪个视频 / 剪片 / 出片 / 做成片 / 剪气口 / 加字幕 / 审阅一下 / 改一版」，或给出视频文件/路径要求剪辑、处理、做成片时，必须用本技能。
---

# 混合剪辑（video-hybrid）

> 版本 {{VERSION}}（Windows 公开版 · 本机安装路径由安装器自动替换；源仓库：https://github.com/ZiOstudio/dsh-video-hybrid）
> 本文件是安装后的本机副本，宿主不限 DSH：Codex / Claude Code / WorkBuddy / 其他能读写本机并执行命令的 Agent 都可按本技能走。命令里的 Node 与工具目录都已经写成真实路径。
> 使用前必须读完整份技能；安装/修复/自检看仓库 README 与 docs/。

一句话：**所有片子默认走 ChatCut 免费层当主剪辑台**。本地只做 ChatCut 做不了或免费额度不覆盖的：听写（本地 `jianqi`；ChatCut 转录彻底不用）、标点停顿+能量吸附切点、字幕初稿与人校、五信号挑 Take、脚本对照、交付说明/归档/发布交接。Agent 经 `chatcut-bridge.mjs`/`chatcut-mcp.mjs` 驱动 ChatCut Desktop 本地 MCP，或用 ChatCut Desktop 手动点；**绝不用内置 ChatCut Agent 对话、不买积分、不发起 AI 生成**。本地 `draft/full` 仅作兜底（断网、ChatCut 登录不了、紧急出片时用），不默认走；旧 `hybrid master` 包装路线已删除；审阅页/feedback.json/apply/watch 已删除。

## 最新默认工作方式（2026-12-22）：新手完整样式流 + ASCII 进度条

- **默认对象**：第一次用混合剪辑、想亲手在 ChatCut 里玩字幕样式/小样模板/小窗/音乐的新手。完整可读流程卡在 `{{WORKSPACE}}\新手完整样式流程.md`；对用户仍要按本节的交互规则执行，不能只丢文档。
- **开工先列全流程并持续更新 ASCII 进度条**（8 格对应 8 步；每完成一步打卡播报一次，不等于每步停等）：
  `1/8 接单确认 → 2/8 原片备份 → 3/8 听写/切气口/字幕初稿 → 4/8 校字幕（人） → 5/8 送进 ChatCut（Agent） → 6/8 ChatCut 包装（人） → 7/8 导出/说明/归档 → 8/8 verify 验收`。示例：`[###-----] 3/8`。每步播报“刚完成什么 / 下一步谁做什么 / 是否在等你”。
- **默认只停两次（第 4 步、第 6 步）**：
  1) 第 1–3 步自动完成，停在 `3/8`，请用户校 `subs-draft.srt`；用户说“字幕校好了/改完了”前不 `build`。
  2) 用户确认后自动记第 4 步完成并做第 5 步 `build` 送进 ChatCut，明确告诉用户“已送进 ChatCut（项目名…），现在轮到你包装”，停在 `5/8`；等用户说“调好了/可以导出”前不 `finish`。
  3) 用户确认后自动做第 7–8 步：`finish` 本地导出 1080p、交付说明、归档、verify；回报验收结果与成片路径，进度 `8/8`，下一步用户看片。不满意改版回 ChatCut 改后重跑 `finish`，vN 递增。
- **默认第 4、6 步由用户亲手做**；用户明确说“字幕你帮我代校”“你帮我调成…/代调”时才代做，且播报要如实标注“字幕由 Agent 代校/包装由 Agent 代调”，不冒充用户亲自操作。
- **用户指定“默认做到第 X 步”= 本次授权终点**：到 X 就停并提示下一步，不必每个中间关口都停。默认到校字幕→做到 1–3 停；默认到送进 ChatCut→按授权代校并标注，做到 5 停；默认到导出/交付且未给包装要求→按素净默认版做完 6–8（默认字幕样式、无额外音乐/花字/小窗），并说明未做额外包装。
- **操作模式不对时先停提醒捋流程**：开工声明本次是“新手完整样式流”还是“默认验收/素净版”；用户想手动拖原片进 ChatCut、还没说校好/调好就要继续、把默认由用户做的步骤换成 Agent 代做但未授权、终点含糊，或 ChatCut 版本/积分/付费生成/工具返常异常时，先停下说清当前第几步、轮到谁、是否继续，不硬跑。

### 默认增项：讲解动画插片（v1.11+ 默认开启，仍 8 步）

- **默认每片做，用户不需要每次开口要**；只有用户明确说「这条不要讲解动画 / 只做素净纯口播 / 赶时间不做动画」才跳过并在交付里注明。折叠在**第 5 步内部的 5b**：`5a build` → `5b 讲解动画`（Agent 自动选概念、写动画、抽帧自检、推入落位）→ 完成后才停在 `5/8` 告诉用户“已送进 ChatCut，讲解动画也贴好了，现在轮到你包装”。不新增第 9 步、不新增人工关口。
- **配套独立技能**：`chatcut-explainer-anim`（安装器装到各 Agent skills 根的同名目录；也可单独下载 GitHub Release 的 `chatcut-explainer-anim-v<版本>.zip` 给别人用）。做 5b 前完整读取它的 `SKILL.md`，走其中的创作、原生 MG、时间锚点、质检与工具规则。仍只停在原第 4 步校字幕、第 6 步 ChatCut 看片/发修改；用户只想先看插片单时说「先给我看插片单」才另停。
- **内容标准**：奶油纸＋墨线＋黄围巾火柴人的生动概念动画，每段 3–8 秒全屏不透明，只挑 3–4 个值得“演”的概念；放大字卡/淡入淡出花字不是动画。片头片尾留人像，C 段之间回人像；固定帧位按最终口播时间线锚定。
- **工具**：`anim-insert.mjs apply --work <工作>` 推全屏 MG 到 V2「讲解动画」轨、隐藏与插段重叠字幕（其余照常）、写 `animations-state.json`；`check --work <工作> --render` 只读核对时间线与原生抽帧。整片导出后 `verify` 若发现 `animations-state.json` 会自动追加核对动画回执、区间、积分。母版固定在安装目录 `skills\chatcut-explainer-anim\library\`；当次复制到 `<工作>\animations\` 改，应用后别移动/删除源 HTML（ChatCut MG 链接源文件）。
- **边界**：MG 只出画面无音轨、原口播继续；ChatCut 本地渲染/导出 0 点；不调用内置 Agent/AI 生成/云导出。第 6 步改音乐/字幕样式/包装不冲突，但动画区间内别让新增全屏模板压上去；用户裁切/移动切点后固定帧位不会跟随，要重核重贴。默认要动画的片子 ChatCut 不可用就停下说明，不拿本地 `full` 无声量替代；仅有明确不要动画/接受降级才走旧兜底。

## 用户已拍板（2026-12-20 / 2026-12-20e）

- **所有片子默认走 ChatCut 主台**：纯口播、纯录屏、屏录+自拍小窗三支都走。**本地 `full` 只作兜底**（断网、ChatCut 登录不了、紧急出片才用），不默认走；本地 `draft` 也只是兜底预览。
- 只为你的 Agent 的 API/token 付费；**ChatCut 点数零消耗**，不买积分、不订套餐。
- 默认流程固定：**把原片交给我 → `hybrid.mjs prepare` 拷本地 `素材/<片名>/` 工作副本并备份到 `{{ARCHIVE_ROOT}}\视频原素材/<片名>/` → 本地 `jianqi` 听写（自动选本机已有可用引擎：默认 Qwen3-ASR-1.7B，已有兼容 whisper.cpp/faster-whisper 则复用；缺引擎就停，绝不动 ChatCut 转录；出 `cuts.json`、`asr.json`、初稿 `subs-draft.srt`）→ 你在本地改完字幕 → `build` 把原片、切点、改好的 SRT 一起送进 ChatCut → ChatCut 里调样式/切点/小窗/音乐 → ChatCut Desktop 本地导出 → 归档到 `{{ARCHIVE_ROOT}}\成品\<片名>\`**。
- **字幕本地改完再进 ChatCut**：`build` 导入 `subs-draft.srt` 按 SRT 自带时间码挂字幕，不靠 ChatCut 自动识别、不触发转录。
- **素材进 ChatCut 只走 `build` 或 `dual`**：它们是唯一默认导入入口，且都带 `skipTranscription: true`。**禁止手动把原片直接拖进 ChatCut**；如果必须手动导入，先确认不会触发自动转录。
- **ChatCut 免费转录（5 小时一次性）彻底不用**：不保留任何兜底或默认切换标准；用户要手动切云端由他自己来，默认自动化不碰 `trigger_transcript`。
- **旧 `hybrid master`/包装母版路线彻底删除**：代码、命令、文档、流程表全部删掉，不留旧入口。
- **审阅页取消**：不再生成 `审阅-<片名>-vN.html`；`feedback.json`、`apply`、`watch` 已从代码和文档删除（`make-review.mjs` 已删）。**改版在 ChatCut 内完成**：改版链条 = 在 ChatCut 里改字幕/切点/样式/小窗/音乐 → ChatCut 重新本地导出（重跑 `finish` 触发）→ `finish` 收尾 → 归档到 归档目录，`vN` 递增。
- **交付说明保留**：`交付说明.md` 继续由 `delivery.mjs` 生成，并与成片一起归档为 `<片名>-vN-交付说明.md`。
- **成品归档规则**：目录 `{{ARCHIVE_ROOT}}\成品\<片名>\`；命名 `<片名>-vN.mp4` + `<片名>-vN-交付说明.md`，`vN` 为导出版本号；移动硬盘没接时本地暂存（`归档待同步.json`），接上后 `hybrid.mjs sync-output --work <工作目录>` 补拷（下次归档也会自动先补）；交付说明一并归档。ChatCut 项目文件、`chatcut-build.json`、`chatcut-dual.json` 只留工作目录，不随成片归档。
- **双机位默认**：`dual` 首选，剪映击掌对齐兜底；第一条真实双机位素材自然验证，不满意再切剪映。小窗参数默认宽=画面高×25%、右下留 4%、圆角 18% 宽，可在 ChatCut 里继续微调，不是锁死。
- 录屏的 ChatCut Auto Screen Recorder 之后讨论，当前录制仍 OBS/手机。

## 硬入口（不可绕过）

- **剪辑任务只有本技能一个入口。** 用户给视频文件/路径，要求剪一下、剪辑、处理这条素材、加字幕、剪气口、出片、做成片：先加载本技能，按最新版流程走。
- **只准用 `{{TOOLS_DIR}}\` 官方命令。** 禁止绕开流程手写 ffmpeg/ffprobe 裁切、拼接、烧字幕、转码成片或一次性脚本；禁止用 `video-studio`、剪映、PR、达芬奇替代主流程。唯一例外：双机位剪映对齐兜底；断网/ChatCut 登录不了/紧急出片时用本地 `hybrid.mjs full`。
- **交付前必须过门禁**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" verify --work "<工作目录>"`，拿到 `"ok": true` 才算完成；`finish` 末尾会自动跑 verify 并以非零退出信号拦住未过版本，但交付时仍必须报告 verify 结果。正常 ChatCut 主台 `route` 必须是 `chatcut-main` 且 `exportSource=chatcut-local-export` + 有 `exportTaskId`；`--out` 手动指定成片记 `manual-out`，默认不通过，确认是用户手动从 ChatCut 导出后才可 `verify --allow-manual-export`，交付写明“手动导出”。本地 full 兜底须显式 `--allow-fallback`，交付写明“本地 full 兜底”和原因。没过不许说“剪完了/交付完成”，不许只交手搓 mp4。

## 三条分支（没有别的）

| 分支 | 素材 | 路线 |
|---|---|---|
| A 纯口播（单路） | 手机/电脑摄像头拍的人像，或 OBS 单路 | 本地听写/切点/校字幕 → `build` → ChatCut 调样式/包装 → `finish` |
| B 纯录屏（单路，无小窗） | OBS 录屏 + 讲解，只有一条视频 | 同 A；没有小窗步骤 |
| C 屏录 + 手机自拍小窗（双机位） | 电脑 OBS 录屏（主）+ 手机原生相机录人（带美颜） | 两路同目录 → `dual --export` 出 `双机位合成母版.mp4`（剪映兜底）→ 母版当唯一原片走 A 的路线（本地听写/校字幕 → `build` → ChatCut 包装/最终导出） |

## 什么时候用 / 开跑

- 用户给一条或两条视频素材做成片（口播、录屏、讲解都行）；抱怨剪映收费也走这套。
- 不适用：纯切片（AutoClip/HotClip 的活）、付费 AI 生成（视频/图片/数字人/配音/音乐/翻译）——不做。
- 听到「剪一下 / 剪辑一下 / 粗剪一下 / 帮我剪一下」直接开跑，不问流程：`ffprobe` 报素材 → 落素材 → 本地 `jianqi` → 可选 `takes`/`script` → 字幕人校 → `build` → ChatCut 调样式/包装（或交回用户）→ `finish` → 归档。

## 模型推荐（v1.9，强制遵守）

- **先复用，后推荐**：有人电脑已有可用本地听写引擎（千问/whisper.cpp/faster-whisper）就用现成的，不再下载模型。一个都没有时，不许张口默认千问：先让 `check-machine.ps1 -Json` 看 `modelRecommendation`（按内存与物理核数：低配 `base`≈57MB；≥16GB且≥6核 `small`≈181MB；≥32GB且≥12核 `large-v3-turbo`≈547MB；运行时约9MB）。安装器 `-AsrPreset auto` 会自动按推荐下载轻量 whisper.cpp；用户想用千问或其它档位才显式传 `-AsrPreset qwen3|base|small|large-v3-turbo`。
- 预检必须先报 `existingEngines` 与 `modelRecommendation`；别在低配机硬推 2.3GB 千问，也别在已有可用模型时重复下载。其他未适配引擎不冒充可用。

## 本地听写引擎适配层（v1.8，强制遵守）

- 目标不是绑定千问，而是**不花 ChatCut 5 小时免费转录也能拿到本地字幕初稿+切点**。`tools/video/asr/` 自动盘点：①千问（同款完整运行时+6模型即可复用）②whisper.cpp（已有 whisper-cli/whisper-cpp + ggml/whisper `.bin/.gguf`）③faster-whisper（已有 Python 包+本地 `model.bin` 模型目录）。优先级 `qwen3 → whisper-cpp → faster-whisper`，可用 `VIDEO_HYBRID_ASR_ENGINE` / `--engine` 指定。
- 可复用路径：千问旧配置/安装 deps/`VIDEO_HYBRID_QWEN_ROOT|EXE`/`-QwenSourceDir`；whisper.cpp `VIDEO_HYBRID_WHISPER_CPP_BIN`+`VIDEO_HYBRID_WHISPER_CPP_MODEL`（PATH/常见缓存也自动找）；faster-whisper `VIDEO_HYBRID_FASTER_WHISPER_PYTHON`+`VIDEO_HYBRID_FASTER_WHISPER_MODEL`。**复用已有引擎阶段不 pip install、不下载模型、不移动/删除已有模型**；只有本机一个可用引擎都没有时，安装器才按硬件推荐下载轻量 whisper.cpp 运行时+模型到自己的 deps（默认不再下千问）。
- 统一输出 `asr.json`：provider + capabilities + segments[].words[]；词级可用走完整档，只有段级时间标 `wordTimestamps=false` 降级并告警（切点精度降低），无任何有效时间戳报错。`cuts.json` 记录 `asrEngine/asrProvider/asrCapabilities`，交付时如实说明。
- 只读体检：`node tools\video\asr\discover.mjs --json`；`doctor` 检查任一兼容引擎可用，不强制千问。没有可用引擎就直接报错停止，题目是本地听写，**绝不触发或退回 ChatCut 转录**。其他非适配模型不冒充可用。

## 工具（本机 `{{TOOLS_DIR}}`）

- `hybrid.mjs`：本地编排 `prepare / verify / takes / script / adopt / sync-output`；本地兜底 `draft / full`（**仅兜底，不默认走**）。无 `master`、无 `apply`、无 `watch`。`verify` 是只读交付门禁。
- `jianqi.mjs`：**唯一听写路线**。由 `asr/` 适配层自动挑选本机已可用的本地引擎：千问 / **whisper.cpp** / **faster-whisper** 任一模型齐全就复用；都没有时安装器按硬件推荐轻量 whisper.cpp（v1.9，不再默认千问）；运行时无可用引擎就报错停下，**绝不回退 ChatCut 转录**。可用 `--engine auto|qwen3|whisper-cpp|faster-whisper` 指定。拿到统一字/词时间戳后按标点停顿 + 波形能量吸附切气口，产出 `cuts.json`、`asr.json`（记 `asrProvider`/`asrCapabilities`）、`subs-draft.srt`（已有人工版不覆盖，`--reset-subs` 才重出）。
- `audio-edit.mjs`：能量包络 + 停顿预算表（被 jianqi/takes 共用）。
- `takes.mjs`：五信号挑 Take 候选（只出候选不自动删）；`script.mjs`：脚本对照（漏说/重说/多说）。
- `qwen-video-asr.mjs` + `asr/`：本地听写适配层。`asr/discover.mjs` 只读盘点已有引擎/模型；`contract.mjs` 统一输出与校验；`index.mjs` 选择并调用 qwen3 / whisper-cpp / faster-whisper。段级时间戳引擎自动降级并标记，无可用引擎直接失败；不消耗 ChatCut 转录。
- `chatcut-mcp.mjs`：ChatCut Desktop 本地 MCP 客户端（stdio JSON-RPC，零依赖，直接接官方 `chatcut-mcp.cmd`）。
- `chatcut-bridge.mjs`：三座桥 `build / finish / dual` + `doctor`。
- `anim-insert.mjs`：默认 5b 讲解动画工具。`apply --work <工作> [--plan animations.json] [--dry-run] [--keep-captions]` 推 MG/隐藏重叠字幕/写 state；`check --work <工作> [--render]` 只读核对。
- `render-final.mjs`：本地兜底渲染器；同时导出 `buildCues` 给 jianqi 生成 SRT 初稿复用。
- `delivery.mjs`：生成 `交付说明.md`（`adopt`/`full` 调用）。
- `doctor.mjs`：安装体检（只读）。

## 命令

```
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" prepare --title <片名> --work <工作目录> --material <本地素材目录> --input <原片> [--input <第二路原片>] [--script <口播稿.md>]   # 开工：本地素材副本 + 归档目录 视频原素材底档（盘不在排队）+ 可选脚本快照
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\jianqi.mjs" --input <源视频> --out <工作目录> [--dry] [--reset-subs]   # 自动选本机可用引擎（默认 Qwen3-ASR；已有兼容 whisper.cpp/faster-whisper 复用）；可用 --engine 指定；旧 --asr / --model 被忽略并提示
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" takes --work <工作目录>
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" script --work <工作目录> [--script 脚本.md]
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\chatcut-bridge.mjs" build --work <工作目录> [--input <源视频>] [--cuts <cuts.json>] [--srt <字幕.srt>] [--new]
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\anim-insert.mjs" apply --work <工作目录> [--plan animations.json] [--dry-run] [--keep-captions]   # 默认5b：build 后讲解动画落位/隐藏重叠字幕/写 animations-state.json
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\anim-insert.mjs" check --work <工作目录> [--render]   # 默认5b只读回读/原生抽帧
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\chatcut-bridge.mjs" finish --work <工作目录> [--resolution 480p|720p|1080p] [--out <手动导出的mp4>]   # 默认 1080p；4K/native 硬拦截；落盘后自动 verify，未过退出非零；--out 记 manual-out，需 verify --allow-manual-export
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\chatcut-bridge.mjs" dual --main "<本地素材副本：屏录>" --phone "<本地素材副本：手机>" --work "<工作目录>" --export
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" adopt --work <工作目录> --video <ChatCut 导出的 mp4> [--title <片名>]
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" sync-output --work <工作目录>
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" verify --work <工作目录> [--allow-fallback] [--allow-manual-export]   # 只读交付门禁；正常主台不加参数；本地 full 兜底才加 --allow-fallback；手动 --out 成片才加 --allow-manual-export
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" draft --input <源视频> --work <工作目录>
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" full --input <源视频> --work <工作目录>
```

| 命令 | 作用 / 产出 | 状态 |
|---|---|---|
| prepare | 开工登记：原片拷本地 `素材/<片名>/` 工作副本 + 备份到 `{{ARCHIVE_ROOT}}\视频原素材/<片名>/`（盘不在进 `原素材待备份.json`）+ 可选稿子快照到工作目录（`脚本.md`）+ `project.json` 标题与 `prepare.json`；同名不同内容冲突不覆盖、报错退出；片名不得含 Windows 禁用字符（\ / : * ? " < > |）或 CON/PRN 等保留名 | 已实现，临时目录实测 |
| jianqi | 本地听写引擎由 `asr/` 自动选（默认 Qwen3-ASR；已有兼容 whisper.cpp/faster-whisper 复用；缺引擎报错拒绝回退 ChatCut）→ `cuts.json` + `asr.json`（含 provider/capabilities）+ 首次 `subs-draft.srt`；`--dry` 不渲 clean 预览；`--engine` 可指定 | 已实现；千问真实全流程通过，Whisper 适配器有离线/假CLI测试，真实 Whisper 模型待实测 |
| build | 读 `cuts.json` 按保留区间逐段摆 ChatCut V1（`push_asset` 带 `skipTranscription:true`），把 `subs-draft.srt` 按自带时间码导入字幕轨；写 `chatcut-build.json` | 已实现，夹具验证；真实素材待验 |
| finish | ChatCut Desktop 本地导出 1080p → `hybrid adopt` → `final-vN.mp4` + `交付说明.md` + 归档 `成品\<片名>\<片名>-vN.mp4` 与 `<片名>-vN-交付说明.md`（归档目录；盘不在进 `归档待同步.json`）；写 `chatcut-result.json`（含 `exportSource`、`exportTaskId`、`archiveStatus`）→ **自动跑 verify**，未过退出非零 | 已实现，实测 |
| dual | `analyze_multicam_sync` 波形偏移 → 自动装配 V1 屏录 + V2 右下圆角小窗 + 静音非主收声 → `--export` 出 `双机位合成母版.mp4`；写 `chatcut-dual.json` | 已实现，夹具验证；真实双机位待自然验证；剪映兜底 |
| adopt / sync-output | 外部成品接回收尾（不重渲、不生成审阅页）/ 接上移动硬盘后补拷待同步成品与交付说明、原片待备份；**不覆盖同名不同内容旧归档**；成功后回写 `state.history[].delivered` 与 `chatcut-result.deliveredPath` | 已实现，实测 |
| verify | **交付门禁（只读）**：查 prepare.json / project.json / cuts.json / asr.json / subs-draft.srt / state.json / final-vN.mp4 / 交付说明.md；主台必须 chatcut-main，`exportSource=chatcut-local-export` 且有 `exportTaskId`（手动 `--out` 为 `manual-out`，须 `--allow-manual-export`）；build/result 版本、项目、归档路径一致、积分记录齐全且不变；成品与同版交付说明在 `成品\<片名>\`（内容一致）或待同步队列；盘在时核对原片底档与本地副本一致；full 必须 `--allow-fallback` 并标 local-fallback | 已实现，实测 |
| takes / script | 挑 Take 候选 / 脚本对照报告 | 已定 |
| draft / full | **本地兜底，不默认走**：720p 粗剪（`draft` 强制压到 720p）/ 完整稿（`full` 不缩放、跟随源片分辨率，不强制 1080p；1080p 源出 1080p，2K 源保 2K）；full 同样只出成片+交付说明+归档，不生成审阅页 | 保留兜底 |

`<工作目录>` 建议放素材旁边或 `工作/<片名>/`，保留 `cuts.json`、`asr.json`、`segfull.json`、`subs-draft.srt`、`blocks.json`、`project.json`、`state.json`、`final-vN.mp4`、`交付说明.md`、`交付说明-vN.md`、`chatcut-*.json`。ChatCut 项目文件与 `chatcut-build.json`、`chatcut-dual.json` 不进成品归档。

## 默认流程（ChatCut 主台，从拍到成品）

0. **录制（ChatCut 外）**：OBS 录屏 mkv；手机原生相机录人（带美颜）。双机位见下节。
1. **开工登记（ChatCut 外）**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" prepare --title <片名> --work <工作目录> --material <本地素材目录，如 剪辑\素材\<片名>> --input <原片> [--input <第二路原片>] [--script <口播稿.md>]`。原片拷成 `素材/<片名>/` 工作副本，并自动备份到 `{{ARCHIVE_ROOT}}\视频原素材\<片名>\`（原文件名不变；没插盘就记 `原素材待备份.json`，接上后 `sync-output` 补）；提供了稿子就把快照拷成工作目录 `脚本.md`；写 `project.json` 标题与 `prepare.json`。以后所有本地步骤只用本地素材副本，归档底档只读不动；同名不同内容拒绝覆盖、报错。
2. **本地听写 → 切点 → 字幕初稿（ChatCut 外，我自动跑）**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\jianqi.mjs" --input <本地素材副本> --out <工作目录> --dry`（自动选择本机已有可用听写引擎：默认 Qwen3-ASR；也可 `--engine` 指定；已有兼容 whisper.cpp/faster-whisper 则复用，不用下千问；没有可用引擎直接报错，绝不动 ChatCut 转录；不加 `--dry` 会多渲一份 clean 预览，不必要；旧 `--asr` / `--model` 参数会被忽略并提示）。产出 `cuts.json`、`asr.json`、`subs-draft.srt`；Qwen 原始字级结果留在 `asr/qwen-chars.json`、`asr/qwen.txt`、`asr/qwen.srt`。停顿按前词标点给：逗号 0.40s / 句号 0.55s / 换段 0.70s / 删口癖后拼接 0.04s（无标点素材退回 0.25s 呼吸）；边界用波形能量吸附真正开口位置，`--no-energy` 只在削波/强底噪时关。SRT 初稿按 `cuts.json` 的保留区间把逐词时间映射到新时间线（无转场重叠，与 ChatCut 逐段首尾相接一致）；**已存在 `subs-draft.srt` 时不覆盖**（保护人工校对版），要重出初稿加 `--reset-subs`。**ChatCut 转录不用**。
3. **可选：挑 Take / 脚本对照（ChatCut 外，我自动）**：多遍重录跑 `takes` 出 `blocks.json` 候选（五信号：ASR 置信度 0.30 / 口癖 0.20 / 句子完整性 0.20 / 语速 0.15 / 有声静音比 0.15；Qwen 适配的置信度恒为 1.0，该信号与尾词低置信判据不具区分力，实际靠其余信号），只出候选不自动删；写了脚本跑 `script` 出《脚本对照.md》（漏说/重说/多说）。
4. **字幕本地人校（ChatCut 外，你手动或我按你意见改）**：在 `subs-draft.srt` 里改错别字/专有名词，只改字不动时间轴；专有名词必须人过一遍。**改完才进 ChatCut**。
5. **建 ChatCut 主台项目（本地命令驱动 ChatCut）**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\chatcut-bridge.mjs" build --work <工作目录> [--input <源视频>]`。新建本地项目 `<片名> · ChatCut主台`（画布/帧率跟源片，帧率就近吸附 ≤60），按 `cuts.json` 保留区间逐段摆 V1 首尾相接；`subs-draft.srt` 按 SRT 自带时间码导入字幕轨（不靠 ChatCut 自动识别、不触发转录）；原片导入 `skipTranscription: true`。产出 ChatCut 项目 + `chatcut-build.json`。**素材进 ChatCut 只有 `build`（单路）和 `dual`（双机位同步）两个入口**；禁止手动把原片拖进 ChatCut（会自动触发云端转录），必须手动导入时先确认不会触发自动转录。
   **默认 5b 讲解动画（除非用户说本条不要）**：按配套技能 `chatcut-explainer-anim` 做——读校好字幕/文稿与字级时间，在 `<工作>\animations\*.html` 写纯 SVG/CSS/JS 全屏概念动画（参考其 `library\` 母版，本地 Chrome `?__preview=1&t=<秒>` 多帧自检），写 `animations.json`；确认 ChatCut Desktop 运行后 `anim-insert.mjs apply --work <工作>` → `check --work <工作> --render`，写完 `animations-state.json` 且检查通过才停在第 6 步。此阶段用户不动手，仍只停第 4、6 步。
6. **ChatCut 里剪辑与包装（ChatCut 内，你手动或我经 MCP）**：拖/裁/排轨/静音/小窗微调；字幕改字、套 49 套内置样式（含 20 套动态）、逐词强调、字幕动画；文字模板、动效模板、Design Style（32 套口播包装）；自定义花字/动效由我经 MCP 写模板；官方曲库 311 首音乐/516 个音效、淡入淡出、自动 ducking、音频效果。都是 0 点。**主台没有单独的本地 720p 粗剪**——ChatCut 时间线本身可预览，粗剪/细调都在 ChatCut 里。
7. **导出 + 接回收尾（导出在 ChatCut，收尾回本地）**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\chatcut-bridge.mjs" finish --work <工作目录>` → ChatCut Desktop **本地导出**（默认 1080p，免费无水印 0 点，禁止云导出；只允许 ≤1080p 本地导出）→ `hybrid adopt`：`final-vN.mp4`、`交付说明.md`（另存 `交付说明-vN.md` 快照）、`state.json`、`chatcut-result.json`；归档到 `{{ARCHIVE_ROOT}}\成品\<片名>\<片名>-vN.mp4` 与 `<片名>-vN-交付说明.md`。`vN` 是导出版本号，每次 `finish` 递增。`finish` 末尾自动跑只读 `verify`；正常自动导出有 `exportSource=chatcut-local-export` 与 `exportTaskId`；`--out <手动导出的mp4>` 记 `manual-out`，不冒充自动导出。归档不覆盖同名不同内容旧版本（冲突报警、不进待同步）。
8. **改版链条（在 ChatCut 内完成）**：看导出的成片 → 发现问题直接在 ChatCut 里改字幕/切点/样式/小窗/音乐 → ChatCut 重新本地导出（重跑 `chatcut-bridge finish` 时由 ChatCut Desktop 执行）→ `finish` 收尾（`hybrid adopt` 出交付说明并归档）→ 成品落到 `{{ARCHIVE_ROOT}}\成品\<片名>\<片名>-vN.mp4` 与 `<片名>-vN-交付说明.md`，`vN` 递增。**不在本地成片上二次编辑，没有本地审阅页/feedback/apply/watch。**
9. **交付门禁（必须过）**：`finish` 会自动跑 `verify` 并以退出码反映结果；独立复验 `& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" verify --work <工作目录>` → 输出 `"ok": true` 才算交付；手动 `--out` 版本默认不过，只有确认用户手动从 ChatCut 导出后才加 `--allow-manual-export`；正常 ChatCut 主台 `route=chatcut-main`，`version` 与 `final-vN.mp4` 一致，`archiveStatus=archived`（归档目录已归档成对文件）或 `pending`（盘没接，待同步队列里有）。本地 `full` 兜底只有加 `--allow-fallback` 才通过并标 `route=local-fallback`，必须在交付里写明兜底原因。**verify 未过不得宣称完成，不得交出手工裁剪文件。** 交付同时报：verify 的 ok/route/version/archiveStatus、成片路径（工作目录 + 归档目录归档或待同步）、交付说明路径、时长/体积/字幕条数、这一版改了什么。
10. **发布前检查（可选）**：字幕已人工过一遍、通读 `交付说明.md`；发布到各平台由你自行决定，本套件不包含发布器，也不自动上传或发布。

### 归档规则

- **成品**：`{{ARCHIVE_ROOT}}\成品\<片名>\<片名>-vN.mp4` + `<片名>-vN-交付说明.md`；`vN` 与 `final-vN.mp4` 一致；工作目录仍保留 `final-vN.mp4`、`交付说明.md`、`交付说明-vN.md`。
- **原片底档**：`{{ARCHIVE_ROOT}}\视频原素材\<片名>\` 保留原文件名，开工 `prepare` 自动备份；本机 `素材/<片名>/` 是工作副本。原片底档放进去后不改名、不移动；底档不自动随成品版本变化。
- **移动硬盘没接/目录不可用**：不报错退出、照常本地干活；成品与交付说明留在工作目录并写 `归档待同步.json`；原片留在本地素材副本并写 `原素材待备份.json`。**接上后**：`& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" sync-output --work <工作目录>` 补拷两类并清队列（成品、原片各自建 `<片名>` 子目录）；下次归档也会先自动补；仍有剩余时返回非零。
- **只归档成片与交付说明、原片**；ChatCut 项目文件、`chatcut-build.json`、`chatcut-dual.json` 只留工作目录，不复制到 归档目录。中间产物（听写、切点、字幕、final-vN、双机位合成母版等）只留本机工作目录。
- **不自动写的两个文件夹**：`视频粗剪后` 保留原名作旧流程/手工存档，ChatCut 主台默认不产出；`文稿` 你手工维护，用到哪份稿在 `prepare` 传 `--script`，快照进工作目录（之后改 G 稿件不影响已剪项目）。
- **环境变量（换盘/自检）**：`DSH_VIDEO_ARCHIVE_ROOT` 改归档根（默认 `{{ARCHIVE_ROOT}}`）；`DSH_VIDEO_OUTPUT_DIR` 覆盖成品目录；`DSH_VIDEO_SOURCE_ARCHIVE_DIR` 覆盖原片底档目录。自检只用临时目录，不往真实归档目录写测试。

- **归档只增不改（O1）**：目标 `成品\<片名>\<片名>-vN.mp4` 或同版交付说明已存在且内容不同 → 报警、拒绝覆盖、不写入待同步队列；内容相同则跳过复制。`archiveOutput` 与 `sync-output` 补拷同一规则。
- **导出源可核对（O2）**：`chatcut-bridge finish` 自动本地导出写 `exportSource=chatcut-local-export` + `exportTaskId`；`--out` 手动指定成片写 `exportSource=manual-out`、无任务号，`verify` 默认拒收，需显式 `--allow-manual-export` 并在交付写明“手动导出”。
- **补盘回写（O4）**：`sync-output` 补拷成功后回写 `state.history[].delivered`、`chatcut-result.deliveredPath/deliveredMdPath/archiveStatus`。
- **原片底档核对（O5）**：`verify` 在 归档目录可用时核对 `视频原素材/<片名>/` 底档存在且与本地素材副本内容一致；归档目录不可用但本地副本在则告警不误杀；底档缺失/内容不一致且无本地副本时拒收。
- **片名校验（O6）**：`prepare --title` 拒绝含 `\ / : * ? " < > |`、控制字符、以点/空格结尾、Windows 保留设备名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）；避免建出怪目录或归档失败。

## 双机位路线（手机人像 + 电脑录屏 → 先合成为单路母版）

**用户已拍板（2026-12-15 录制，2026-12-20/20e 默认）**：不用 OpenScreen / Recordly / USB 摄像头方案；人脸用手机原生相机录，电脑同时录屏，开录后手动击掌打同步点。

### 1. 录之前
- **手机（人脸）**：系统原生相机，不用剪映拍摄。1080p、30fps，与电脑录屏帧率一致（60fps 就两边都 60）；打开相机美颜，长按锁 AE/AF，飞行模式/免打扰；机位固定，取景头部到胸口，眼睛在画面上 1/3。**手机录音保持开启**（拍手声/人声要进手机音轨）。
- **电脑（屏幕 + 人声）**：OBS 只录显示器采集，不加摄像头源。不覆盖「摄像头1080」场景/配置，另开专用配置；改 OBS 设置前先问，动前备份。输出 mkv，分辨率/帧率与手机对齐，码率够看清屏幕文字。先试录 10 秒回放。
- **人声只规划一路**：默认电脑麦克风；本机默认是摄像头 `2K USB Camera-Audio`（16 kHz），回放发闷/底噪大就改让手机原生相机同时收人声，最后留手机那路。若另接好麦用电脑那路。

### 2. 开录
1. 电脑先点 OBS 开始录制，手机再点原生相机录像；两边都开录后，对手机镜头清楚拍手 **2–3 下**（间隔约半秒），停 1 秒再开口。击掌是音轨对齐点，不是到屏幕里找手。
2. 正常讲；卡了停半秒从整句开头重来；结束先停 1 秒再关。把 OBS mkv 和手机原片交回 `hybrid.mjs prepare`（两个 `--input`）：本地素材副本放 `素材/<片名>/`，底档备份到 `{{ARCHIVE_ROOT}}\视频原素材/<片名>/`。

### 3. ChatCut Desktop 自动同步并出母版（首选：`dual`；剪映兜底）
流程固定为：**两路原片经 `prepare` 归位（本地 `素材/<片名>/` 工作副本 + 归档目录 `{{ARCHIVE_ROOT}}\视频原素材/<片名>/` 底档）→ `dual` 用本地素材副本同步、装配、静音一路、本地导出 `双机位合成母版.mp4` → 母版当唯一原片 → 本地 `jianqi` 听写、改 `subs-draft.srt` → `build` 进 ChatCut 主台继续包装和最终导出；之后不再直接碰两路原片**（除非要改小窗/重导母版）。
```powershell
& "{{NODE_EXE}}" "{{TOOLS_DIR}}\chatcut-bridge.mjs" dual --main "<本地素材副本：屏录>" --phone "<本地素材副本：手机>" --work "<工作目录>" --export
```
`dual` 做五件事：① 建本地项目（画布/帧率跟屏录）；② 导入两路（`skipTranscription: true`）；③ `analyze_multicam_sync` 按波形算偏移（两路必须录到同一人声/拍手；判不出会报错提示走剪映兜底；不拉伸画面）；④ 建 V2「人像小窗」轨：V1 屏录铺满，V2 手机按偏移落位（相对屏录 t=0），宽 = 画面高 × `--window`（默认 0.25），右下留 `--margin`（默认 0.04），圆角 18% 宽；默认只留屏录人声（手机轨 −60 dB 静音），`--voice phone` 反过来；⑤ `--export` ChatCut Desktop 本地导出 `双机位合成母版.mp4`（**默认直接 1080p**、无水印、0 点；`--resolution` 只可显式降档到 480p/720p/1080p，`4K`/`native`/其它值硬锁拒绝、不调用导出；已拍板选 A 用默认 1080p）。写 `chatcut-dual.json`（偏移、落点帧、窗口矩形、导出路径）。
- 小窗参数可在 ChatCut 同一项目里继续微调，再本地导出新母版；默认参数不是锁死。
- **夹具已验证**：两路差 3 秒 → `offsetSeconds=-3`、手机落第 90 帧（3.0s），导出 15 秒 1280×720，t=1s 无窗、t=5s 右下窗 180×102 在 (1049,589)，手机音轨 −60 dB，积分 3→3。**真实双机位素材等第一条实拍自然验证**，不满意再切剪映。

### 4. 剪映兜底（ChatCut 判不出同步/版式不达标或验证不满意时）
1. 剪映新建草稿：电脑录屏放主轨铺满，手机原片加为画中画放上层。
2. 两路原声先都留着，放大波形找到那串拍手尖峰，拖动/裁开头到两串拍手峰逐一重合；拍手只是同步点，成片开头从拍手之后正文起。
3. 对齐后只留一路人声（默认静音手机；用手机人声就静音电脑），不能有双重人声或拍手残留。
4. 小窗：选中手机 → 蒙版 → 圆形 → 羽化 0 → 直径约画面高 1/4（1080p 约 270px）→ 右下角距右、下各留 3–5%；要方形/圆角矩形就用裁剪/圆角；以不挡按钮、光标、字幕为准。
5. 只用基础画中画/蒙版/裁剪，不用会员花字/贴纸/模板；导出到 `<工作目录>\双机位合成母版.mp4`，H.264、分辨率/帧率与素材一致、质量优先高码率（1080p 16–20 Mbps）。之后同样把母版当唯一原片走主台流程。

## ChatCut 免费层规则与点数红线（写死）

- **驱动方式**：① Agent 经 `chatcut-bridge.mjs`/`chatcut-mcp.mjs` 调 ChatCut Desktop 官方本地 MCP（外部 Agent 推理消耗你的 Agent token，不扣 ChatCut 点数）；② 你在 ChatCut Desktop 手动点；③ 内置 ChatCut Agent 对话——**禁用**（扣 ChatCut 点数，本账号只有 3 个一次性送点）。手动和外部 Agent 都 0 ChatCut 点数，哪个顺手用哪个。脚本调用前后只读 `read_billing`，积分不一致打警告；看到“积分/升级/云导出/生成确认”立即停手、不点确认。
- **0 点允许**：上传/整理素材、手动剪辑排轨（切/裁/拖/多轨/静音/摆小窗）；标准字幕编辑、49 套内置字幕样式（含 20 套动态）、逐词强调、字幕动画；文字模板、动效模板、Design Style（32 套口播包装）、自定义花字/动效（Agent 经 MCP 写模板）；官方曲库 311 首音乐、516 个音效、淡入淡出、自动 ducking、音频效果；多机位同步（`analyze_multicam_sync` / AI Multicam Editor，外部 Agent 驱动不要求付费套餐、不收额外生成费）；**ChatCut Desktop 本地导出 ≤1080p、无水印**。
- **红线（一律禁用）**：**内置 ChatCut Agent 对话**；**任何 AI 生成**（AI 视频、图片、配音/TTS、AI 音乐、音效生成、数字人、口型、视频翻译——要付费套餐 + 扣点）；**云导出**（超免费额度要积分/升级，Agent 提交还会自动开始）；**4K/8K 导出**；**透明 ProRes 4444 单独导出**；**把动效烘进剪映/PR/达芬奇工程或草稿**；**X 连接器**发帖/实时统计（单独计费）；**转录超额/触发云端转录**。ChatCut 免费转录 5 小时一次性彻底不用；`build`/`dual` 导入均为 `skipTranscription: true`；不要手动把原片拖进 ChatCut。
- **默认导出**：ChatCut Desktop 本地导出 **1080p、无水印、0 点数**；**禁止云导出**；导出后接归档（归档目录）和交付说明。

## 脚本对照（可选，写了脚本就一定跑）

脚本 = 打算说的话；听写 = 实际说的话。三种只有对照才能发现的问题：

| 类型 | 含义 | 为什么自动剪气口抓不到 |
|---|---|---|
| **漏说** | 脚本里有、嘴上没出现 | 听写里根本没这句，没有信号 |
| **重说** | 同一句说了 2 遍以上 | 换了说法字面不同，词级去重看不出 |
| **多说** | 嘴上说了、脚本里没有 | 即兴发挥，可能跑题 |

两列：`口播词` + 可选 `备注`，一行一句 15–30 字，句末必须有标点（标点决定停顿预算）：
```
1. 大家好，今天讲一下这个功能
2. 我们先看第一个问题 | 这里语速放慢
```
`|` 后是备注；`//` 注释跳过；`-` 项目符号剥掉。文件名 `脚本.md/脚本.txt/script.md/script.txt` 放工作目录，`hybrid script --work <目录>` 跑。报告只列事实，删不删由人判断。

## 新工作区怎么接 / 换电脑

- 正常使用请用安装器生成的工作区：`{{WORKSPACE}}`。在你的 Agent 里打开这个文件夹（DSH / Codex / Claude Code / WorkBuddy 等），说「剪一下」即可；本技能的硬入口已写在那里。
- 其它工作区要用：把 `{{WORKSPACE}}\AGENTS.md` 的硬入口段落复制到那个工作区的 `AGENTS.md`，并在那个目录里给素材/工作目录。
- 多电脑安装：每台电脑运行同一仓库的 `scripts\install.ps1`；换盘/换归档目录改 `config.json` 的 `archiveRoot`（或环境变量 `DSH_VIDEO_ARCHIVE_ROOT`），不要把别台机器的路径拷来。
- 开工前用 `& "{{NODE_EXE}}" "{{TOOLS_DIR}}\doctor.mjs"` 体检；依赖目录在套件的 `deps/`。

## 硬规则

- **唯一入口，禁止绕路**：剪辑任务只走本技能和 `tools\video\` 官方命令；禁止手写 ffmpeg/ffprobe 裁切、拼接、烧字幕、转码成片或一次性脚本；禁止用 `video-studio`、剪映、PR、达芬奇替代主流程（双机位剪映对齐兜底除外）。
- **未过 `verify` 不算完成**：`finish` 落盘后自动跑 verify，失败非零退出；独立复验 `& "{{NODE_EXE}}" "{{TOOLS_DIR}}\hybrid.mjs" verify --work <工作目录>` 必须 `"ok": true`。主台 `route=chatcut-main` + `exportSource=chatcut-local-export` + 有 `exportTaskId`；`--out` 手动导出 `manual-out` 须显式 `--allow-manual-export` 并在交付写明；本地 full 兜底须 `--allow-fallback` 并写明原因。旧工程/手工拼的目录过不了门禁，不得当新方案成片交付。
- **归档/原片/片名保护**：成品归档与补拷绝不覆盖同名不同内容旧版本；`sync-output` 成功后回写交付记录；verify 盘在时核对 G 原片底档内容；片名只用安全字符。
- **默认所有片子走 ChatCut 主台**（`build → ChatCut 调样式/包装 → finish`）；本地 `draft/full` 仅兜底（断网、ChatCut 登录不了、紧急出片），不默认走。本地 `full` 不缩放、跟随源片分辨率，不强制压成 1080p；`draft` 才强制压到 720p。
- **永远从原片重渲**，不在 `final-vN.mp4` 上二次编辑；ChatCut 主台进的是原片（双机位是合成母版）。
- **素材进 ChatCut 只走 `build` 或 `dual`**，都带 `skipTranscription: true`；禁止手动拖原片进 ChatCut（除非确认不会触发自动转录）。
- **ChatCut 点数零消耗**：红线见上；默认只允许 Desktop 本地导出 ≤1080p 无水印。默认仍是 ChatCut Desktop 本地导出 1080p、接受 1080p 成片；`finish`/`dual` 的 `--resolution` 硬锁只放行 `480p/720p/1080p`（只可降档），传 `4K`/`native`/其它值直接报错退出、不调用 ChatCut 导出。
- **听写只听本地 `jianqi`**：电脑已有千问 / **whisper.cpp** / **faster-whisper** 任一兼容引擎且模型齐全就直接复用；没有现成引擎时安装器按硬件推荐轻量 whisper.cpp（低配 base≈57MB / 16GB small≈181MB / ≥32GB且≥12核 large-v3-turbo≈547MB），**不再默认推荐/下载千问**，千问只在已有同款或显式 `-AsrPreset qwen3` 时用。三者都没可用就报错停，**ChatCut 转录彻底不用、绝不回退消耗 5 小时额度**；停顿预算逗号 0.40 / 句号 0.55 / 换段 0.70 / 口癖拼接 0.04 秒（不许一律压 0.25s）；素材没标点先补标点再剪；切点以波形能量吸附为准，不吃字头。首次产出 `subs-draft.srt`，已有则保留人工版。
- **字幕一定人过一遍**：本地听写（任何模型，千问/Whisper 等）都可能把专有名词/新英文词听错（ZiO、哔哩哔哩 Toy、饮食模拟…）；先改 `subs-draft.srt` 再进 ChatCut。
- **挑 Take 只出候选，不自动删**；用户点头才算数。
- **没有审阅页/feedback/apply/watch**；改版链条 = ChatCut 改 → ChatCut 重新本地导出（重跑 `finish` 触发）→ finish 收尾 → 归档，`vN` 递增。
- **收尾复用 `hybrid adopt`**：`finish` 导出后自动归档到 `{{ARCHIVE_ROOT}}\成品\<片名>\<片名>-vN.mp4` 与 `<片名>-vN-交付说明.md`；盘不在进 `归档待同步.json`，接上后 `sync-output` 补拷。只归档成片与交付说明（另加原片底档由 prepare 备份）；ChatCut 项目/`chatcut-build.json`/`chatcut-dual.json` 留工作目录。
- **开工先 `prepare`**：原片先进本机 `素材/<片名>/` 工作副本 + 备份到 `{{ARCHIVE_ROOT}}\视频原素材/<片名>/` 底档（原文件名不变）。归档底档已存在同内容就跳过；同名不同内容拒绝覆盖、报错退出，等人工改名。用了稿子才传 `--script` 拷快照；`文稿`、`视频粗剪后` 不自动搬写。
- 帧率跟随源片（`--fps auto` 默认，标准帧率就近吸附上限 60）；本地兜底字幕默认 54px、Microsoft YaHei、粗体白字、`marginV 86`（压到 Element 抬到 130）；转场 0.3 秒叠化借帧居中。

## 区域处理

审阅页已取消；画面上要盖的区域直接用 ffmpeg 裁剪矩形处理：模糊 `boxblur`、盖图 `overlay`、裁切 `crop`、去标 `delogo`（或在 ChatCut 里手动加遮罩/盖图）。无痕 AI 修补本机没有，别承诺。

## 已知限制 / 未验证

- 只支持 Windows（字体路径 `C:\Windows\Fonts`）；需要 ffmpeg 9+ 带 libass + ffprobe。
- 本地听写（默认 Qwen3-ASR；也可复用 whisper.cpp / faster-whisper）都可能把专有名词/新英文词听错，靠人工校 `subs-draft.srt`。
- whisper.cpp / faster-whisper 适配器已通过离线解析/假 CLI/发现与安装器复用测试，**尚未在真实 Whisper 模型上做中文成片验证**；结果可能因模型/版本差异，请按 `tests/README.md` 边界复核。
- **三座桥只在合成夹具上验证过**（积分 3→3）：真实复杂素材（长片、多段、60fps、真实拍手、不同画幅）尚未验证；**真实双机位素材等第一条自然验证**。`build`/`dual` 靠两路都录到同一人声/拍手；判不出报错走剪映兜底；小窗默认圆角矩形 18% 宽，其他版式在 ChatCut 里手动调。
- ChatCut 不能完全离线；断网/登录不了/紧急出片才用本地 `draft/full` 兜底；兜底不生成审阅页，成片照常归档（盘不在进待同步）。
- 本地 `takes` 仍只出候选；没有审阅页后，换遍在 ChatCut 里手动做。
- ChatCut 界面若弹生成/积分确认一律取消；费用以 `read_billing` 为准。
- 录屏 Auto Screen Recorder 之后讨论；ChatCut 发布/Analytics 不采用。
