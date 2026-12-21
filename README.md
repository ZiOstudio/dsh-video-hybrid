# DSH Video Hybrid · Windows 一键剪辑流水线

把 **DSH + ChatCut Desktop** 接成一套能直接用的免费剪辑流程：DSH 负责留底、听写、切气口、出字幕初稿、送进 ChatCut、自动验收和归档；ChatCut 负责真正的画面/字幕样式/音乐包装，并由 Desktop **本地导出**（默认 1080p 无水印）。**不买 ChatCut 积分、不用内置 Agent 对话、不用 AI 生成、不用云导出。**

> 当前版本 **v1.0.1**，仅支持 **Windows 10 / 11 x64**。ARM64 Windows、macOS、Linux 暂不支持。

---

## 1. 先让 Agent 帮你查电脑行不行

把仓库链接和下面这句话一起发给对方的 Agent（支持读网址 + 在本机跑 PowerShell 的 Agent，例如 DSH）：

> 读 `https://github.com/ZiOstudio/dsh-video-hybrid` 根目录的 `AGENT_START_HERE.md`，按里面的步骤只检查我这台 Windows 电脑能不能装 video-hybrid。只检测、先别安装或改设置；用大白话告诉我结果、缺什么、下一步做什么。

也可以自己双击或运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-machine.ps1
```

检测是**只读**的：只看系统、CPU、内存、磁盘、显卡、Node/ffmpeg、DSH、ChatCut 和本地听写是否已装；不上传任何信息、不改设置、不装东西。  
预检通过不等于万事俱备：装完还要跑 `doctor.mjs` 并用一段真实口播做听写自检，才知道显卡加速与 ChatCut 是否真正可用。

---

## 2. 硬件底线（`requirements/hardware.json` 是唯一标准）

| 项目 | 承诺可用（最低线） | 说明 |
|---|---|---|
| 系统 | **Windows 10 / 11 x64** | ARM64 / Mac / Linux / 32 位不支持 |
| CPU | **4 核以上常见 x64 CPU** | 不要求独立显卡 |
| 内存 | **16GB** | **8GB 仅试验性**，能试但不保证流畅；<8GB 判不适合 |
| 硬盘 | 安装盘至少 **10GB 空余** | 模型+运行时约 2.3GB；素材、工作目录、成片另需空间 |
| 显卡 | **不要求、不限品牌** | NVIDIA / AMD / Intel 通用（DirectML + Vulkan 通用接口，**不装 CUDA**）；约 4GB 以上显存更快，没有/不支持就自动走 CPU，听写慢但能跑 |

听写是本地 **Qwen3-ASR-1.7B + ForcedAligner-0.6B**（int4 量化）。CPU 模式可用，只是慢：上游文档实测 50 秒音频约 19.6 秒（RTX 5050 笔记本走显卡约 2.6 秒）。显卡不分品牌：**安装器不装显卡专属 SDK**，统一走通用 DirectML/Vulkan；`auto` 会依次尝试 `DirectML+Vulkan → 仅 Vulkan 解码+CPU 编码 → 全 CPU`，因此 NVIDIA、AMD、Intel 或老电脑都不用手动选驱动。  
**v1.0 不包含云端听写**：不用注册云账号、不用买 API、不把声音上传给第三方。

---

## 3. 装之前电脑上要有什么

- **DSH（DeepSeek Harness）**：已安装并能正常打开。本套件不安装 DSH 本体。
- **ChatCut Desktop**：已安装、登录一个免费账号，正常启动过一次（这样 `%APPDATA%\ChatCut\chatcut-mcp.cmd` 才会出现）。
- 网络（仅安装时下载依赖用）。装好听完写后可断网本地使用（ChatCut 登录状态仍需有效）。
- **不需要**自己装 Python、Node、ffmpeg、Qwen 模型：安装器会检查并自动准备缺失的 Node/ffmpeg/Qwen 运行时和模型（约 2.3GB）。

---

## 4. 安装（一条命令）

推荐在 GitHub 页面点 **Code → Download ZIP**，解压到一个短路径（如 `D:\dsh-video-hybrid`），或 `git clone` 后打开 PowerShell：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

也可以只预检：`... -File .\scripts\check-machine.ps1 -Json`。

安装器**不需要管理员权限**，默认装到当前用户目录，不会碰系统级目录：

- 套件与依赖：`%LOCALAPPDATA%\video-hybrid\`
- DSH 技能：`%USERPROFILE%\.agents\skills\video-hybrid\SKILL.md`（把命令里的 Node、工具目录写成你电脑的真实路径）
- 专用剪辑工作区：`%USERPROFILE%\Documents\video-hybrid-workspace\`（自动写好硬入口 `AGENTS.md`）
- 成品与原片归档：`%USERPROFILE%\Videos\video-hybrid\`（`成品\<片名>\`、`视频原素材\<片名>\`）

可自定义目录：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 `
  -InstallRoot "D:\video-hybrid" `
  -Workspace "D:\MyVideos\剪辑" `
  -ArchiveRoot "E:\MyVideoArchive"
```

若想强制听写方式，可加 `-QwenDevice auto|cpu|gpu`（默认 `auto`）。`cpu` 适合显卡驱动不稳或想稳定跑慢一点；`gpu` 只尝试显卡加速，不会自动退回 CPU。以后也可以改 `config.json` 里的 `qwenDevice`。

安装器最后自动运行 `doctor.mjs`。`doctor` 全绿才算装好；如果只差 ChatCut 登录，先打开 ChatCut 登录一次，再运行：

```powershell
& "$env:LOCALAPPDATA\video-hybrid\deps\node\node.exe" "$env:LOCALAPPDATA\video-hybrid\tools\video\doctor.mjs"
# 如果你的 Node 在系统 PATH 里，直接：
node "$env:LOCALAPPDATA\video-hybrid\tools\video\doctor.mjs"
```

> 已有 Node 22+ 时安装器直接用它；没有时会把便携 Node 下载到 `%LOCALAPPDATA%\video-hybrid\deps\node\`。

---

## 5. 第一次剪片：你只做三件事

**你负责：交素材 → 校字幕 → 看片点头；DSH 负责跑腿和质检；ChatCut 是包装剪辑台。**

1. 打开 DSH，把工作目录切到 `%USERPROFILE%\Documents\video-hybrid-workspace\`（或你自定义的 `-Workspace`）。
2. 把录好的视频路径、片名发给它，说一句：**「按 video-hybrid 剪一下，片名《……》，素材在 ……」**。有口播稿就一起给（`.md/.txt`）。
3. DSH 自动：`prepare` 开工留底 → 本地听写切点出 `subs-draft.srt` → 告诉你去改 `工作目录\subs-draft.srt`。**把错别字、人名、专有名词改对，保存**（这是唯一必须由人做的细活）。
4. 改好告诉 DSH 继续：它 `build` 送进 ChatCut；你可以在 ChatCut 里自己调字幕样式/切点/小窗/音乐，也可以直接口述要求让 DSH 经本地 MCP 代点。**不要点内置 ChatCut Agent、AI 生成或云导出。**
5. DSH 运行 `finish`：ChatCut Desktop 本地导出 1080p → 自动生成 `交付说明.md` → 归档成品并自动 `verify`。最后看一遍成片，不满意就说怎么改 → 在 ChatCut 改 → 再 `finish`，版本 v2、v3 递增。

每一步产出的文件、目录、命令见 [docs/快速上手.md](docs/快速上手.md)；流程原理见 [docs/流程说明.md](docs/流程说明.md)。

**双机位（手机人像 + 电脑录屏）**：两路一起交给 DSH `prepare`（两个 `--input`），先 `chatcut-bridge.mjs dual --export` 合成母版，再把母版当唯一原片继续上面流程。手机必须原生相机开美颜，两边开录后对镜头拍手 2–3 下。详见 [docs/双机位.md](docs/双机位.md)。

---

## 6. 这台电脑能不能用、出问题怎么办

- 先跑 `scripts\check-machine.ps1`（硬件/软件预检）。
- 再跑 `doctor.mjs`（安装完整性：ffmpeg、模型、ChatCut 启动器、技能、归档目录）。
- 常见报错：见 [docs/故障排查.md](docs/故障排查.md)。
- 更新/重装/换盘/卸载：见 [docs/更新与卸载.md](docs/更新与卸载.md)。

---

## 7. 仓库里有什么、不有什么

**仓库里（纯文本，克隆/下载很快）**

```
AGENT_START_HERE.md         给别人的 Agent 的只读预检协议
README.md                   人看的说明（本文件）
requirements/hardware.json  硬件/软件门槛唯一标准
scripts/check-machine.ps1   只读预检 → JSON/人话
scripts/install.ps1         安装器：复制、下载依赖、写配置、装技能、建工作区、doctor
tools/video/                12 个剪辑脚本（纯 Node ESM，无 npm 依赖）
skills/video-hybrid/        DSH 技能模板（安装时替换本机真实路径）
templates/AGENTS.md         专用剪辑工作区硬规则模板
docs/                       小白教程、流程说明、双机位、故障排查、更新卸载
tests/                      维护者回归测试/小样自检（需要仓库源码 + 本机依赖）
LICENSE                     MIT（本套件原创代码；第三方保留各自许可）
```

**仓库里没有（安装器从官方来源下载，或需你自行安装）**

- **DSH、ChatCut Desktop**：需你自行安装；本仓库不打包、不修改它们。
- **ffmpeg/ffprobe、便携 Node、Qwen 运行时与模型（约 2.3GB）**：安装器按官方下载地址获取，`requirements/hardware.json` 有体积估算；不进 Git 仓库（GitHub 不适合放 2GB 二进制）。
- **你的素材、成片、工作目录、字幕、记忆库、会话、账号、API Key、Cookie**：绝不上传、绝不收集。
- **麦田 handoff、旧版桌面速查卡/内部维护工具**：不属于 v1.0 公开安装范围。

第三方下载来源：
- Qwen3-ASR-GGUF（HaujetZhao）：<https://github.com/HaujetZhao/Qwen3-ASR-GGUF>（预编译运行时 release `v0.1`；模型 release `models`：`Qwen3-ASR-1.7B-gguf.zip` + `Qwen3-ForceAligner-0.6B-gguf.zip`）。第三方模型/运行时遵循其各自许可，本仓库不重新分发。
- ffmpeg：<https://www.gyan.dev/ffmpeg/builds/>（essentials 完整构建，含 libass）。
- Node.js：<https://nodejs.org/>（缺失时下载最新 LTS 便携版）。

---

## 8. 费用、隐私与红线

- **ChatCut 只用免费层**：本地编辑、内置模板、官方音乐/音效、本地导出 ≤1080p 均按免费说明使用；**不买积分、不订阅、不点内置 Agent 对话、不发起 AI 生成、不点云导出、不用 4K/透明 ProRes、不用 ChatCut 转录**。
- **听写在本机**，音频不上传；`v1.0` 没有云端听写。若电脑太慢，先读 `docs/故障排查.md` 的 CPU 模式说明。
- **显卡不绑定品牌**：NVIDIA、AMD、Intel 共用 DirectML/Vulkan；AMD 与 NVIDIA 都能自动尝试，失败自动降级 CPU。预检的显存/显卡型号只是参考，装完真实听写自检才算数。
- `verify` 验收默认要求：ChatCut 主台自动导出（有 `exportTaskId`）、积分前后不变、工作产物齐全、归档在 `成品\<片名>\`；手工拼的 mp4 不能冒充完成。
- `scripts/check-machine.ps1` 不包含任何网络请求，只读本机系统/软件状态，不读取你的素材、账号或密钥。

---

## 9. 许可

本仓库原创脚本、技能文本、安装/检测脚本与文档采用 **MIT License**（见 [LICENSE](LICENSE)）。ChatCut、DeepSeek Harness、Qwen3-ASR、ffmpeg、Node.js 等第三方软件和模型归各自权利人，按各自许可使用；本项目与它们没有隶属或官方背书关系。
