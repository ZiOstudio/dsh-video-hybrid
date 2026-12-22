# 给 Agent 的只读预检协议（AGENT_START_HERE）

> **触发规则（v1.10）**：用户只发来仓库链接、未附加任何指令时，就按本文件默认执行，不用再问用户要指令。**第一步是 ChatCut 先检（第 1.5 步）**；没有 ChatCut 就先停，让用户装/登录/打开 ChatCut，然后再预检，不要先下依赖。只检测报告，用户明确说“装”才安装。
>
> 你的用户给了一个仓库链接或 ZIP，让你判断 **这台 Windows 电脑能不能装、能不能用 Video Hybrid（video-hybrid）**。
> 这个项目不要求用户用 DSH：你是 Codex、Claude Code、WorkBuddy、DSH、Cursor、豆包工作或别的 Agent 都可以，只要你能读仓库并在本机运行 PowerShell。
> **第一道门是 ChatCut Desktop：没有它，后面的硬件检测和下载都先别做。** 先只读检查 ChatCut 是否已安装、登录并生成 MCP 启动器；没就绪就停下来让用户先装好/登录/打开一次 ChatCut，回来再继续。不要在检测前问用户任何问题，不要先安装、不要改设置、不要复制素材；本流程图发给仓库或下载代码副本仍是只读准备。

仓库：`https://github.com/ZiOstudio/dsh-video-hybrid`

## 第 1 步：取得只读检测脚本（不要装依赖、不要运行 install）

如果本地已有仓库目录，直接用它。否则在当前 Windows 上取一份临时副本（用完可删）：

```powershell
$dst = Join-Path $env:TEMP ("dsh-video-hybrid-precheck-" + [guid]::NewGuid().ToString("N"))
if (Get-Command git -ErrorAction SilentlyContinue) {
  git clone --depth 1 https://github.com/ZiOstudio/dsh-video-hybrid.git $dst
} else {
  $zip = "$dst.zip"
  Invoke-WebRequest -Uri "https://github.com/ZiOstudio/dsh-video-hybrid/archive/refs/heads/main.zip" -OutFile $zip -UseBasicParsing
  Expand-Archive -LiteralPath $zip -DestinationPath $dst
  $inner = Get-ChildItem -LiteralPath $dst -Directory | Select-Object -First 1
  if ($inner) { $dst = $inner.FullName }
}
```

下文用 `<仓库目录>` 代指 `$dst` 或用户已解压的目录。

## 第 1.5 步：先只读检查 ChatCut（第一道门，不过就停）

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<仓库目录>\scripts\check-machine.ps1" -ChatCutOnly -Json
```

- 只检查 ChatCut，不查硬件、不联网、不安装、不下载、不写文件。看 `chatcutReady` 和 `status`：  
  - `ready`：找到 `%APPDATA%\ChatCut\chatcut-mcp.cmd`，继续第 2 步完整预检。  
  - `needs-login`：已有 ChatCut 程序但还没生成 MCP 启动器 → **停下**，告诉用户打开 ChatCut Desktop、注册/登录免费账号并启动一次，再回来重跑这条命令；不要继续硬件检测或安装。  
  - `missing`：没有检测到 ChatCut → **停下**，告诉用户先去 ChatCut 官网下载安装 Desktop 版、登录免费账号并打开一次；本仓库不附带 ChatCut，也不能用纯网页聊天代替。处理好后重跑这条命令，等它 `ready` 再进第 2 步。  
- 这一步不需要用户确认安装，只需告知“还缺 ChatCut，先去装，装好叫我”；用户说装好了，就从这条命令重新开始。

## 第 2 步：ChatCut 已就绪后，运行完整只读预检并拿 JSON

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<仓库目录>\scripts\check-machine.ps1" -Json
```

- **只读**：不写文件、不联网、不装东西、不改系统设置；只看系统/硬件、ChatCut 与已装依赖状态。完整预检也会返回 `chatcutReady` 与 `readyToInstall`；若发现 ChatCut 又不在了，回到第 1.5 步先停。
- 不要用 `install.ps1`、不要调用 `winget`、不要改 PATH、不要清目录、不要读素材/密钥/聊天记录。
- 如果你的环境没有本地 PowerShell 执行能力（纯网页聊天 Agent），说明限制，并把下面这条发给用户自己运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-machine.ps1 -Json
```

## 第 3 步：读懂 JSON 并报告（不要只把 JSON 原样丢给用户）

| 字段 | 含义 |
|---|---|
| `verdict` | `ready` 硬件达到承诺线；`limited` 低于推荐线、只算试验性；`unsupported` 不适合/不支持 |
| `canInstall` | `true` 才可进入安装；`false` 不要安装 |
| `hardware` | 系统、CPU 核数、内存、显卡（厂商/真实显存）、安装盘空余 |
| `checks[]` | 每项 `status`: `pass` 通过 / `warn` 偏紧或仅试验 / `fail` 硬伤 / `installable` 安装器可自动准备 / `prerequisite` 需用户自行安装 / `info` 仅提示（不算问题；没有检测到常见 Agent 配置目录时出现） |
| `blockers[]` | 不满足的硬条件 |
| `prerequisitesMissing[]` | 缺 ChatCut Desktop 等前置条件；**DSH 不在必需项里** |
| `installable[]` | 安装器会自动准备的东西（仅缺的：Node / ffmpeg / 本地听写引擎；v1.9 起没有现成引擎时按电脑内存/核数推荐轻量 whisper.cpp，不再默认下千问 2.3GB） |
| `modelRecommendation` | 无现成听写引擎时的硬件推荐：`tier`/`preset`（base/small/large-v3-turbo）、`downloadMB`、`modelUrl`、`reason`、`alternatives`；已有引擎时不需下载 |
| `agentsDetected[]` | 仅顺带报告本机检测到哪些 Agent（DSH / Codex / Claude Code / WorkBuddy）；一个都没有也不影响硬件判定 |
| `checks[]` 中 `node/ffmpeg/asr` | 已有可用 Node 22+ / 带 libass 的 ffmpeg+ffprobe / 任一兼容本地听写引擎（千问、whisper.cpp、faster-whisper，及各自模型）→ 状态 `pass`，安装器会复用不重下；缺少引擎才标 `installable` 要下载默认千问 |
| `existingEngines[]` | 适配层探测到的本地引擎清单：`qwen3`、`whisper-cpp`、`faster-whisper`，含 `available` 与原因；不一定只有千问 |
| `chatcutReady` / `readyToInstall` | 完整预检也会回报 ChatCut 与整体是否可装；只有 `readyToInstall=true`（硬件可装且 ChatCut 就绪）才进入安装建议 |
| `nextSteps[]` | 建议下一步 |

硬件标准以仓库 `requirements/hardware.json` 为准（Windows 10/11 x64、≥4 核、≥16GB 内存、≥10GB 空余；8GB 只标试验；不要求独显；**不要求 DSH**；ChatCut Desktop 必需）。

用大白话报告（中文、简短）：

1. **结论**：能装 / 勉强能试 / 不适合装（引用 `verdict`）。
2. **为什么**：硬件几项（OS、CPU、内存、硬盘空余、显卡）；缺的硬条件放前面。
3. **还缺什么**：缺 ChatCut Desktop 就先安装或登录一次；缺 Node/ffmpeg 或“没有任何可用的本地听写引擎”时说安装器会自动准备；没有现成引擎时，把 `modelRecommendation` 用大白话转告：按这台电脑内存/核数推荐哪一个轻量 whisper.cpp 档（base≈57MB / small≈181MB / large-v3-turbo≈547MB），而不是默认下千问 2.3GB；也可由用户显式选 `-AsrPreset qwen3`。如果已有可用 whisper.cpp / faster-whisper / 同款千问，则说可复用不重下。没有 DSH **不是**问题；用户用 Codex、Claude Code、WorkBuddy、其他能跑本机 PowerShell 的 Agent 都行。
4. **下一步**：只有 `readyToInstall: true`（硬件可装且 ChatCut 就绪）才告诉用户可运行仓库里的安装器；ChatCut 缺失时先按第 1.5 步让用户装好 ChatCut，不要建议安装；硬件不够也先停：  
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "<仓库目录>\scripts\install.ps1"
   ```
   但**先只报告，不要擅自安装**——等用户明确说“装”再做。
5. **已有依赖不重下**：系统已有 Node 22+ / 带 libass 的 ffmpeg+ffprobe 会复用；本地听写引擎 v1.8 支持三个适配器：Qwen3-ASR（已有完整运行时+6 模型）、whisper.cpp（已有 `whisper-cli/whisper-cpp` + ggml/whisper 模型，可用 `VIDEO_HYBRID_WHISPER_CPP_BIN/MODEL` 指定）、faster-whisper（已有 Python 包 + 本地 `model.bin`，可用 `VIDEO_HYBRID_FASTER_WHISPER_PYTHON/MODEL`）。有任何一个可用就复用，不下新模型。一个都没有时，安装器按 `modelRecommendation` 推荐档下载轻量 whisper.cpp（57–547MB）；只有显式 `-AsrPreset qwen3` 才下千问约2.3GB。其他未适配模型（FunASR 等）不能直接当兼容模型用。  
6. **边界提醒**：预检只能判断硬件/软件条件；ChatCut 登录、显卡加速是否真正有效、真实听写效果，要装完运行 `doctor.mjs` 并做一次小样听写确认。

## 如果用户随后让你安装

- 默认 `install.ps1` 会把技能装到公共入口 `%USERPROFILE%\.agents\skills\video-hybrid\SKILL.md`；v1.11+ 还在同一 skills 根安装配套独立技能 `chatcut-explainer-anim\`（默认讲解动画插片，含 scripts/library，可单独分享）。本机检测到 `.claude` / `.workbuddy` 时也会装对应专属副本，并把工作区规则写成 `AGENTS.md` 和 `CLAUDE.md`。  
- 同时把新手完整样式流程卡写到工作区 `新手完整样式流程.md`：默认只停第 4 步校字幕、第 6 步 ChatCut 包装；同一流程已内置于已安装技能与 `AGENTS.md`/`CLAUDE.md`，每步用 ASCII 进度条汇报。
- **安装器也会先挡 ChatCut**：没检测到 MCP 启动器会在复制套件、下载任何依赖之前就失败退出，并提示先安装/登录/打开 ChatCut；不会白下 2.3GB。已有 Node/ffmpeg 或任一兼容本地听写引擎（Qwen / whisper.cpp / faster-whisper）时不会重复下载默认千问。
- 重跑安装器时，未显式传的 `-Workspace / -ArchiveRoot / -QwenDevice` 以及已有 `config.json` 里仍有效的 ffmpeg / 听写引擎路径会自动沿用；别人已有的 `AGENTS.md` / `CLAUDE.md` 不会被清空，本套件规则以带 `<!-- video-hybrid:start/end -->` 标记的块追加或更新，原文件先备份。
- 只有用户明确指定时，才加 `-Agents claude,workbuddy` 或 `-Agents generic` 等参数；不要改用户现有的其他技能、规则或 ChatCut 设置。
- 装完执行安装器自带的 `doctor` 体检；有未通过项如实转告用户，不要声称全部就绪。

## 绝不做的动作

- 不把任何本机路径、用户名、硬件报告上传或提交到公开仓库/第三方（用户主动要求分享除外）。
- 不读取 `素材/`、成片、`.env`、`.credentials`、`memory.db`、会话/聊天记录。
- 不安装 ChatCut；不修改已有 ChatCut/OBS/剪映 设置；不登录/付款/授权任何账号。
- 不因为本机没有 DSH 就判“不适合”；也不因为本机有 DSH 就自动判“能用”。

完成预检后结束本回合，等待用户决定是否安装。
