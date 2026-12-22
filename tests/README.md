# 测试记录与维护者回归

## v1.4.0 下载可靠性回归

15. **下载工具离线测试**：`powershell -NoProfile -ExecutionPolicy Bypass -File tests\test-download-utils.ps1` 通过——有效 zip 可读；坏包/截断包被拒；有效缓存不重复下载；损坏缓存自动删除并重下一次；缺失缓存下载一次并校验。  
   初版用 `tar -tf` 误把截断包当有效（bsdtar 返回 0），已改用 `.NET ZipFile.OpenRead` 读中央目录；`EAP=Stop` 下 tar 把坏包 stderr 当终止错误的问题也随之消除。  
16. **真实下载小文件**：`Download-To` 用 Windows 自带 `curl.exe` 从 raw.githubusercontent 下载 `VERSION`，成功后 `.part` 已原子改名，内容为当时远端 `1.3.0`，没有残留分片。  
17. **安装器回归**：点源 `download-utils.ps1` 后隔离安装退出 0、`doctor` 全过、技能版本正确、`app\scripts\download-utils.ps1` 存在。**未实际重下 2.3GB 全量包**；断点续传的 curl 退出码路径与缓存修复路径由单测和真实小文件覆盖，超大文件全量仅做代码路径检查。  
18. **真实撞上 ChatCut 自动更新（2026-12-22）**：本机 ChatCut 从实测基线 0.12.23 自动升到 0.12.27。更新中途旧代码的 MCP 初始化等 20 秒超时后子进程树未清、Node 因管道还开着不退出，导致安装器体检挂住；已修 `chatcut-mcp.mjs`：初始化默认 30 秒超时、失败/超时/close 用 `taskkill /T /F` 清树并拒绝 pending；探针 tools/list 20 秒、两个工具各 12 秒；新增 `tests\test-mcp-timeout.mjs` 用假启动器验证 1.45 秒拒绝、子进程已结束、测试进程干净退出。  
19. **更新完成后的真实新版本探测**：0.12.27 已安装并重开；仓库 doctor 返回 `ok=true, verdict=untested-version`、app 0.12.27 / MCP 0.2.0、必需工具 `missing=[]`、`read_billing` 成功（积分 3）、`list_projects` 成功（12 个项目）；工具总数当时读到 101（稍后另一次 105，未作为阻断条件）→ 符合设计：版本变了、核心接口与只读探针通过，警告继续，结果写 `chatcut` 块。本机正在用的 live 桥也同步了这个修复，doctor 同样 `untested-version`。**未在 0.12.27 上跑真实 build/finish 导出小样**，所以基线仍留 0.12.23，不把它冒充已验证版本。  

## v1.3.0 ChatCut 更新护栏回归

11. **纯离线契约测试**：`node tests\test-chatcut-compat.mjs` 通过——模拟 `tested`、app 版本更新为 `0.13.0` 得 `untested-version` 且 `compatible=true`、缺 `edit_item` 得 `incompatible` 且探针不执行、`read_billing` 没有数值 `availableCredits` 得 `incompatible`、`list_projects` 没有 `projects` 数组得 `incompatible`。不需要启动 ChatCut 或账号。
12. **本机真实只读探测（ChatCut 0.12.23 / MCP 0.2.0 / 102 tools）**：`node tools\video\chatcut-bridge.mjs doctor` 返回 `ok=true, verdict=tested, message=ChatCut 0.12.23 / MCP 0.2.0 与实测记录一致`；`read_billing` 返回 `availableCredits=3`，`list_projects` 返回 `projects` 数组（12 个），`missing=[]`。首次冷启动约 20 秒、热启动约 8 秒；全程未创建/修改项目，未导出，积分未变。
13. **写入前拦截逻辑**：`build/finish/dual` 在写操作前调用同一 `inspectChatCut`；若 `incompatible` 直接抛错退出且不调用任何 doBuild/doFinish/doDual 写入函数；`untested-version` 会打印警告并继续，`chatcut` 证据写入 `chatcut-build.json` / `chatcut-result.json` / `chatcut-dual.json`。该分支由离线单测 + 代码路径验证；未真实篡改 ChatCut 工具制造一次失败写入。
14. **安装后 doctor 回归**：隔离安装 v1.3.0 后 `doctor` 包含真实 ChatCut 只读兼容检查并通过（见 v1.3.0 发布记录）；本机用户自己的 ChatCut 应用目录另存了已知可用备份 `D:\ChatCut-backup-0.12.23`（不在仓库里）。

## v1.2.0 安全更新回归

9. **已有工作区不覆盖**：临时工作区预置别人的 `AGENTS.md`（含“别乱改我的东西”）和 `CLAUDE.md`（含“keep me”）后安装，退出 0；两份原文都保留，本套件规则作为 `<!-- video-hybrid:start -->…<!-- video-hybrid:end -->` 块追加，各出现 1 次；原文件各自备份 `.bak-时间`（共 2 个备份），`doctor` 全过。
10. **重跑安装器不冲掉自定义配置**：首次隔离安装用 `-Workspace/-ArchiveRoot/-QwenDevice cpu/-FfmpegBin/-QwenSourceDir`；第二次只传 `-InstallRoot/-SkillRoot/-Agents generic`，退出 0、`doctorExit=0`；日志出现复用已有 ffmpeg/ffprobe 与本地千问配置；`config.json` 保留原 `workspace`、`archiveRoot`、`qwenDevice=cpu`、外部 ffmpeg/Qwen 路径；工作区原文仍在、标记块仍各 1 次、无新增备份，技能版本 1.2.0。

## v1.1.0 多 Agent 适配回归

6. **预检不再要求 DSH**：`check-machine.ps1 -Json` 在作者机返回 `verdict=ready`、`agentsDetected=DSH,Codex,Claude Code,WorkBuddy`、`prerequisitesMissing=[]`；`checks` 的 Agent 一项为 `pass`，无 DSH 时为 `info`，不影响 verdict。
7. **隔离安装多宿主**：`install.ps1 -Agents claude,workbuddy -SkillRoot <临时> -ClaudeSkillRoot <临时> -WorkBuddySkillRoot <临时>` 退出 0，`doctor` 全过；写出 3 份技能（公共 `.agents/skills`、Claude、WorkBuddy）+ 工作区 `AGENTS.md` 与 `CLAUDE.md`（内容相同），所有 `{{...}}` 占位符 0 残留，技能版本 1.1.0；真实用户 `~/.claude`、`~/.workbuddy` 未被测试写入。`-Agents generic` 只写 1 份公共技能、仍生成两份工作区规则。离线单测 PASS。
8. **没有在真实 Claude Code / WorkBuddy / 豆包工作中逐一实跑完整剪辑**：适配路径按各 Agent 公共约定（公共 `~/.agents/skills`、Claude `~/.claude/skills`、WorkBuddy `~/.workbuddy/skills`）；核心 CLI 与 Claude/通用规则文件已在本机夹具验证。豆包工作没有已知标准 Skill 目录，只能按“能读写工作区并执行 PowerShell，让它先读 `AGENTS.md` + `SKILL.md`”使用，是否自动读文件/跑命令取决于该 Agent 版本。

## 已有自动/手工回归（v1.0.x 发布前）

1. **纯 Node 单测**（不需要模型/ffmpeg）：
   ```powershell
   node tests\test-adapter.mjs
   ```
   覆盖：Qwen 字级结果 → whisper 兼容词块（英文合词、语气词独立、标点归并、3 字排列、分段）；配置层；硬件门槛数值。

2. **安装器隔离实测**（本机已有 ffmpeg/Qwen 资产，用参数复用，不下载 2.3GB）：
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1 `
     -InstallRoot <临时>\app -SkillRoot <临时>\skills -Workspace <临时>\workspace `
     -ArchiveRoot <临时>\archive -NodeExe "<node.exe>" `
     -FfmpegBin "<ffmpeg bin>" -QwenSourceDir "<包含 Qwen3-ASR-Transcribe 的目录>" -Json
   ```
   结果：退出 0；技能与工作区里的 `{{NODE_EXE}}/{{TOOLS_DIR}}/{{ARCHIVE_ROOT}}/{{WORKSPACE}}` 全部替换为本机路径，无残留占位符；`doctor` 14 项全过。
   **下载全新依赖的分支**（无现成 Node/ffmpeg/模型）：URL 与 release 资产已核对；建议发布前在一台干净 Windows 10/11 虚拟机上完整跑一次并记录（本机测试用已有资产，未重复下 2.3GB）。

3. **便携版真实落盘验收**（安装后的 app 工具 + 临时归档根）：
   - `hybrid.mjs prepare` 原片 → 本地素材副本 + `archive\视频原素材\<片名>\`；
   - `hybrid.mjs full` 夹具 → `archive\成品\移植自检\移植自检-v1.mp4` + `-交付说明.md`；
   - `verify` 不带 `--allow-fallback` → 退出 1、`route=local-fallback`；
   - `verify --allow-fallback` → 退出 0、`archiveStatus=archived`、无 errors。

4. **Qwen 纯 Node 适配器**：
   - 与旧 Python `chars_to_whisper` 在同一组输入上文本/词块/时间一致（忽略 JSON 属性顺序/数字 0 vs 0.0 格式）。
   - 真实生成 10 秒中文 TTS WAV，强制 `--device cpu` 调预编译 `transcribe.exe`：输出 `text=大家好，今天我们来测试本地语音识别。这是一条测试视频。`、2 段、27 字级时间戳，`deviceUsed=cpu`，约 11.8 秒。说明**无独显 CPU 模式真实可跑**。
   - v1.0.1 在作者 **AMD Radeon RX 6750 GRE 12GB** 上运行 `--device auto`：默认 DirectML+Vulkan 成功，`deviceUsed=gpu`、2 段、26 字级时间戳、约 12.5 秒（含启动/对齐）。NVIDIA/Intel 按同一通用接口设计但未在本机实机验证；失败自动降级 `gpu-vulkan-only`（仅 Vulkan 解码 + CPU 编码）→ `cpu`。
   - 注：在 DSH 某些受限沙箱目录里 PyInstaller exe 写 txt 可能被拦截（PermissionError）；在普通用户目录/voice-pipeline data 下正常。真正安装到用户 `%LOCALAPPDATA%`、工作区/素材目录可写；若遇 PermissionError，把工作目录放到普通可写文件夹或检查杀软/受控文件夹访问。

5. **预检脚本**：
   - 实机：`verdict=ready`、`canInstall=true`，检测 Win11 x64、22 核、64GB、26GB 空余、AMD GPU（v1.0.1 从注册表读得真实 11.98GB 显存、vendor=amd，而非 WMI 截断的 4GB；Vulkan/DirectML 运行库均在）、Node、ffmpeg、DSH、ChatCut MCP；本地千问标为 `installable`。
   - 说明：硬件不足/非 x64/8GB 的 `limited` 分支目前靠脚本逻辑与 JSON 标准保证，未在真实低配/ARM 机器上跑；发布后欢迎 Issue 报告。

## 未在发布前验证（明确边界）

- 没有第二台全新电脑的完整从零下载（Node+ffmpeg+2.3GB 模型）到 ChatCut 手动登录/真实导出全流程；本机已用合成夹具验证 ChatCut 桥、`verify` 门禁（ChatCut 积分 3→3、本地导出 1080p）。
- 真实双机位素材同步/包装需第一条真实素材自然验证；预检不等于最终 GPU 加速保证。
- v1.0 不含云端听写，不含麦田发布。
