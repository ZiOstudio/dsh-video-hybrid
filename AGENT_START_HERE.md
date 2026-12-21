# 给 Agent 的只读预检协议（AGENT_START_HERE）

> 你的用户给了一个仓库链接或 ZIP，让你判断 **这台 Windows 电脑能不能装、能不能用 DSH Video Hybrid**。
> **不要在检测前问用户任何问题，不要先安装、不要改设置、不要复制素材。先做完只读预检，再用大白话报告。**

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

如果用户已经解压/克隆了仓库，`$dst` 就是那个目录。下文用 `<仓库目录>` 代指。

## 第 2 步：运行只读预检并拿 JSON

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<仓库目录>\scripts\check-machine.ps1" -Json
```

- **只读**：不写文件、不联网、不装东西、不改系统设置；只看系统/硬件与已装软件状态。
- 不要用 `install.ps1`、不要调用 `winget`、不要改 PATH、不要清目录、不要读素材/密钥/聊天记录。
- 如果你的环境没有本地 PowerShell 执行能力（纯网页聊天 Agent），说明限制，并把下面这条发给用户自己运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-machine.ps1 -Json
```

## 第 3 步：读懂 JSON 并报告（不要只把 JSON 原样丢给用户）

关键字段：

| 字段 | 含义 |
|---|---|
| `verdict` | `ready` 硬件达到承诺线；`limited` 低于推荐线、只算试验性；`unsupported` 不适合/不支持 |
| `canInstall` | `true` 才可进入安装；`false` 不要安装 |
| `hardware` | 系统、CPU 核数、内存、显卡、安装盘空余 |
| `checks[]` | 每项 `status`: `pass` 通过 / `warn` 偏紧或仅试验 / `fail` 硬伤 / `installable` 安装器可自动准备 / `prerequisite` 需用户自行安装的前置软件 |
| `blockers[]` | 不满足的硬条件 |
| `prerequisitesMissing[]` | 缺 DSH 或 ChatCut 等前置条件（硬件可能达标但还不能直接开工） |
| `installable[]` | 安装器会自动下载/准备的东西（如 Node、ffmpeg、Qwen 模型约 2.3GB） |
| `nextSteps[]` | 建议下一步 |

硬件标准以仓库 `requirements/hardware.json` 为准（Windows 10/11 x64、≥4 核、≥16GB 内存、≥10GB 空余；8GB 只标试验；不要求独显）。

用大白话报告（中文、简短）：

1. **结论**：能装 / 勉强能试 / 不适合装（引用 `verdict`）。
2. **为什么**：硬件几项（OS、CPU、内存、硬盘空余、显卡）；缺的硬条件放前面。
3. **还缺什么**：缺 DSH / ChatCut 先装或先登录一次；缺 Node/ffmpeg 或 Qwen 说“安装器会自动准备（约 2.3GB 下载）”。
4. **下一步**：`canInstall: true` 时告诉用户可运行仓库里的安装器：
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "<仓库目录>\scripts\install.ps1"
   ```
   但**先只报告，不要擅自安装**——等用户明确说“装”再做。
5. **边界提醒**：预检只能判断硬件/软件条件；ChatCut 登录、显卡加速是否真正有效、真实听写效果，要装完运行 `doctor.mjs` 并做一次小样听写确认。

## 绝不做的动作

- 不把任何本机路径、用户名、硬件报告上传或提交到公开仓库/第三方（用户主动要求分享除外）。
- 不读取 `素材/`、成片、`.env`、`.credentials`、`memory.db`、会话/聊天记录。
- 不把 `video-hybrid` 或 `dsh-video-hybrid` 装进别的目录来“先试试”；本协议只做只读检测。
- 不安装 ChatCut/DSH；不修改已有 ChatCut/OBS/剪映 设置；不登录/付款/授权任何账号。

完成预检后结束本回合，等待用户决定是否安装。
