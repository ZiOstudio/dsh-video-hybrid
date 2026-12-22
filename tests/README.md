# 测试记录与维护者回归

## v1.11.0 默认讲解动画 + 可单独分享的技能包（2026-12-22）

43. **新增独立技能 `chatcut-explainer-anim`**：`skills/chatcut-explainer-anim/` 自带 `SKILL.md`（选概念、原生 MG 契约、风格/运动、抽帧自检、限制）、`README.md`、MIT `LICENSE`、`references/ATTRIBUTION.md`、3 个纯 Node 脚本（`anim-insert.mjs` + `chatcut-mcp.mjs` + `chatcut-paginate.mjs`）与 4 份已验收原创 SVG 母版 HTML（条件堆叠/试错台阶/恐惧乌云/三启动按钮）。不依赖 video-hybrid 主流程、iart 渲染器或 Playwright 即可插入现有 ChatCut 项目；独立使用只需在 `animations.json` 填 `chatcut` 元信息，有 `chatcut-build.json` 时自动读取。  
44. **video-hybrid 接入**：新增 `tools/video/anim-insert.mjs`（与技能内脚本哈希一致）：`apply` 推不透明 MG 到 V2「讲解动画」轨、按帧落位、隐藏重叠字幕、写 `animations-state.json`；`check --render` 回读区间/字幕/原生抽帧；首版不自动覆盖已有 state。`hybrid.mjs verify` 检测到 `animations-state.json` 时追加核对项目/时间线、回执齐全、区间不重叠不越界、积分不变；无动画旧片零影响。SKILL/模板/新手流程/README/docs/安装器改为 **默认每片做 5b**（用户明确说不要才跳过），仍 8 步、只停第 4/6 步；安装器在通用/Claude/WorkBuddy 三个 skills 根同时装独立技能并替换版本占位符。  
45. **离线回归**：`node tests/test-anim-kit.mjs` → **37 passed, 0 failed**：成员/版本文档/哈希同源/占位符/敏感私有路径扫描/三个脚本 `node --check`/独立模式无 build 的 `--dry-run` 帧位换算（163.23s→[4892,5132)）/dry-run 不写 state/离线 state check/越界计划被拒。`node --check tools/video/hybrid.mjs` 通过。  
46. **真实 ChatCut 全片实测（live）**：ChatCut Desktop 0.12.27 / MCP 0.2.0 Free，外部 Agent 本地 MCP。全片 342.976s / 10279帧 @29.97fps，四段 8s 概念动画插入，原口播继续；ChatCut 预览 24/24 帧、导出后 32 帧抽检；本地导出 150s、1080×1906 H.264+AAC、523,920,475B；积分全程 3→3 spending0。正式项目（非仅临时项目）实跑 `anim-insert.mjs apply` 成功：V2 轨+4 动画项+隐藏13条重叠字幕；`check --render` 修正回读 safe-ID（去连字符前10位）后 `ok=true`：可见字幕126、零重叠、原生抽帧20/20、积分3→3。**验证版未归档；公共包未含真实用户素材/私有路径/字幕。**  
47. **独立安装/分享包构建**：`scripts/build-anim-skill.ps1` 生成 `dist/chatcut-explainer-anim-v1.11.0.zip`（11 文件、64,461B、SHA256 `469d9958b8bf86b90a2f3c29923a3fd1af5e7fc0ada565d25e1b92b22c377290`），解压后顶层 `chatcut-explainer-anim/`，SKILL 版本已替换为 1.11.0、无残留占位符；从解压目录运行脚本 help/`--dry-run` 成功。隔离真实安装 v1.11.0（`-QwenSourceDir`/ffmpeg/Node 复用本机，不下载）exit0、`doctorExit=0`；`%TEMP%` 测试根中 `skills/`、`claudeskills`、`wbskills` 三处均有 `chatcut-explainer-anim/SKILL.md` 与 scripts/library，已装脚本可独立干跑；测试临时目录已删。**未在另一台真人电脑/其他 Agent 实机从零安装；未对外部他人发布链接后的网络/客户端兼容做真机保证。**  

## v1.9.0 无现成引擎时按硬件推荐轻量模型（2026-12-22）

37. **不再默认推荐/下载千问**：`check-machine.ps1` 新增 `modelRecommendation`（tier/preset/model/downloadMB/modelUrl/runtimeUrl/reason/alternatives）：低配 base q5_1≈57MB；≥16GB 且≥6核 small q5_1≈181MB；≥32GB 且≥12核 large-v3-turbo q5_0≈547MB；运行时 whisper.cpp 官方 win-x64 zip b5907≈9MB。完整预检本机（RAM 63.9GB/22核）实测输出 `performance / large-v3-turbo / 547MB` 与推荐理由；`checks.asr` 安装提示改为推荐 whisper.cpp，不再说默认千问2.3GB。已有任一引擎仍直接复用。  
38. **安装器 `-AsrPreset auto|base|small|large-v3-turbo|qwen3`**：无现成引擎时 auto 使用 precheck 推荐档，下载 whisper.cpp 运行时解压到 `deps\whisper-cpp\bin`，模型下载到 `models\whisper-cpp`，写 `asrEngine=whisper-cpp`、bin/model；显式 `-AsrPreset qwen3` 才走原千问下载；已有引擎仍优先复用。  
39. **实测进度与边界**：隔离安装 `-AsrPreset base` 时，curl 成功下载并解压 whisper.cpp 运行时 zip（`deps\whisper-cpp\bin` 出现多个 ggml DLL 与 CLI，说明 runtime URL/解压/查找逻辑有效）；但随后 huggingface 模型下载在该测试时段网络超时（curl 28），安装器按预期 exit1 报下载失败并保留可续传 `.part`；清理了临时目录。**未完成真实模型下载→自动体检→真实 Whisper 中文听写端到端验证**；whisper.cpp/faster-whisper 适配器与安装配置仍由离线假 CLI/注入引擎测试覆盖；真实用户首次使用时需网络可达 GitHub/HuggingFace，并人工核对 Whisper 中文成片质量。  

## v1.10.0 只发仓库/Release 链接的默认启动指令（2026-12-22）

40. **只发链接就能启动（在 Agent 会读链接正文的前提下）**：README 顶部新增给“只收到链接、没有补充指令”的 Agent 的默认开工规则：读 `AGENT_START_HERE.md` → 先只读 `check-machine.ps1 -ChatCutOnly -Json` → 缺 ChatCut 先停让用户装/登录/打开 → 就绪后完整预检报硬件推荐模型 → 只报告，用户说“装”才安装。  
41. **多入口内置同一规则**：新增仓库根 `AGENTS.md`（克隆/编程 Agent 自动读）与 `llms.txt`（单文本入口），两者都指向 `AGENT_START_HERE.md`；`AGENT_START_HERE.md` 顶部加触发规则；README 第 2 节改为“只发链接就行”，并记录维护约定：以后每个 Release 说明顶部都保留同一段默认触发指令（Release 页面不展示仓库 README）。  
42. **边界**：仓库内容不能命令一个不打开链接、不抓正文、无本机执行权的 Agent；此类情况下仍需它访问链接或补一句触发语。版本 `1.10.0`；无工具逻辑改动，原有 v1.8/v1.9 测试仍适用（未重新跑真网下载）。  

## v1.8.0 本地听写引擎解耦：不绑定千问，谁能在本地干活就用谁（2026-12-22）

31. **架构**：新增 `tools/video/asr/`：`discover.mjs`（只读盘点已有千问 / whisper.cpp / faster-whisper 及模型，按优先级选）、`contract.mjs`（统一输出+校验+段级降级分块）、`index.mjs`（唯一入口，无引擎直接报错，不退回 ChatCut 转录）、`qwen3.mjs`、`whisper-cpp.mjs`、`faster-whisper.mjs`+`faster_whisper_worker.py`。`jianqi.mjs` 改走统一入口并新增 `--engine`；`cuts.json/asr.json` 记录 `asrProvider/asrCapabilities/asrEngine`。`doctor.mjs` 改为检查任一兼容引擎（检查项现为 14），不再强制千问；`check-machine.ps1` 输出 `checks.asr` 与 `existingEngines`。  
32. **离线单测/假 CLI 测试**：`tests/test-asr-adapters.mjs` 全部 PASS：契约校验（拒绝倒序/越界/空词），whisper.cpp JSON token 解析（`[_BEG_]` 过滤、中文逐字、标点附着、英文空格分新词、`wordTimestamps` 标记），无 token 时降级并标记；faster-whisper 原始 JSON 解析及无词级降级；假 `whisper-cli.cmd` 端到端产出统一结果；假 Python 包同时模拟 `import faster_whisper` 与 worker 输出，端到端产出统一结果；发现优先级（千问>whisper.cpp>faster-whisper）、显式指定、完整运行器路径复用。Python worker `py_compile` 通过。  
33. **真实千问回归（重构后）**：现有千问资产经新适配层 8 秒音频真实识别成功：13.2s、provider=qwen3、deviceUsed=gpu、2段12词、文本正确；`jianqi --dry` 在 10 秒视频切片上真实跑通 14.5s：provider=qwen3、`cuts.json.asrEngine=qwen3`、asr.json capabilities.wordTimestamps=true、保留2段/字幕初稿4条。未改变千问底层 `qwen-video-asr.mjs` 与 `charsToWhisper`。  
34. **安装器跳过千问实证**：设备上只配置假 whisper.cpp（存在 `.cmd` 与 ggml 模型文件，环境变量 `VIDEO_HYBRID_WHISPER_CPP_BIN/MODEL`，没有千问）：`check-machine` 的 `asr=pass` 点名 whisper.cpp、`existingEngines` 显示 `qwen3:False, whisper-cpp:True`；`install.ps1` exit 0 / 10.2s / doctor ok=true：日志“复用已有本地听写引擎：whisper.cpp…不下载默认千问模型”，config `asrEngine=whisper-cpp`、`whisperCppBin/Model` 写入已有路径，无 qwenExe，`deps\qwen`/`deps\_downloads` 均不存在；doctor `本地听写引擎: [True] whisper.cpp`。  
35. **千问安装/体检回归**：全新隔离安装 v1.8.0（`-QwenSourceDir` 复用已有千问、`-FfmpegBin` 复用已有 ffmpeg）10.6s exit 0、doctor `ok=true` 14 项过：adapter 层/本地听写引擎 Qwen3/设备策略 auto 全通过；技能版本 1.8.0 且正文含适配层规则。  
36. **必须如实说的边界**：qwen3 是真实模型/真实流程验证；whisper.cpp 与 faster-whisper 只做了兼容解析 + 假 CLI + 发现/安装器复用测试，**本机没有真实 whisper.cpp / faster-whisper 环境与模型，尚未用真实 Whisper 模型做中文成片质量/时间戳验证**。默认引擎仍为千问，未实测的 Whisper 引擎不冒充等价质量；适配器缺 token/词级时间戳会降级并标记，绝不回退消耗 ChatCut 转录。  

## v1.7.0 ChatCut 先检 + 已有可用依赖不重复下载（2026-12-22）

27. **ChatCut 成为第一道门**：`check-machine.ps1` 新增 `-ChatCutOnly`，只读检查 MCP 启动器：真实环境返回 `chatcutReady=true, status=ready`；把 `CHATCUT_MCP_CMD` 指向不存在路径返回 `false, status=missing` 和“先停，不要继续硬件检测/安装下载”的 nextSteps。完整预检 JSON 新增 `chatcutReady`、`readyToInstall`、`chatcut{status,message,launcherPath,...}`；ChatCut 缺失时 `readyToInstall=false`，nextSteps 首条为“⛔ 先停”。`AGENT_START_HERE` 改为第 1.5 步先跑 `-ChatCutOnly`，未就绪先让用户安装/登录/打开 ChatCut，之后才做完整预检。  
28. **安装器先挡 ChatCut，不白下 2.3GB**：`install.ps1` 在复制套件/下载前再次确认启动器；用 `CHATCUT_MCP_CMD` 指向不存在路径测试，exit 1、InstallRoot/SkillRoot/Workspace 均未创建，报错明确“本次未复制套件、未下载任何依赖、未修改技能或工作区”。  
29. **已有可用依赖复用**：`check-machine` 现在会报告 Node 22+（PATH 或安装的便携 Node）、带 libass 的 ffmpeg+ffprobe（环境变量/PATH/安装 deps）、完整兼容的 Qwen3-ASR 运行时+6 模型（`VIDEO_HYBRID_QWEN_ROOT/EXE`、旧安装 deps 等）为 `pass` 并注明“可复用不重下”；缺失/过旧才 `installable`。安装器在原有旧 config/`-NodeExe`/`-FfmpegBin`/`-QwenSourceDir` 基础上，新增复用 `DSH_FFMPEG_PATH`+`DSH_FFPROBE_PATH`（带 libass）、`VIDEO_HYBRID_QWEN_ROOT`/`VIDEO_HYBRID_QWEN_EXE`（exe+6 模型齐全）、`%LOCALAPPDATA%\video-hybrid\deps\qwen` 已有完整同款。隔离安装（不传 ffmpeg/Qwen 路径，只设环境变量指向本机已有资产）：预检 `ffmpeg/pass`、`qwen/pass`；安装 10.4s exit0、doctor 全过，日志含“复用环境变量指定的 ffmpeg/ffprobe”“复用…本地千问”，`config.json` 写入已有外部路径，`deps\ffmpeg`、`deps\qwen`、`deps\_downloads` 均未创建（未下载）。  
30. **边界**：其他 ASR 模型（Whisper/FunASR/通用 LLM 等）不能直接替代 Qwen3-ASR-Transcribe+ForcedAligner 接口，文档已写明需适配器；未实际拿其他模型做替换测试。已有 ffmpeg 但缺 libass 时自动流程会准备完整版（显式 `-FfmpegBin` 可强制指定已有目录）；已有 Node <22 会另备便携 Node 不覆盖系统。未在无 ChatCut 的全新电脑跑完整安装（仅隔离验证失败即停）。  

## v1.6.0 新手完整样式流程已接入实际安装物（2026-12-22）

24. **不是只放说明文档**：新增 `templates/BEGINNER_STYLE_FLOW.md`，同时把默认流程/ASCII 进度条/两次停点/“默认做到第X步”/异常先提醒规则写入：
    - `skills/video-hybrid/SKILL.md`（安装后 Agent 实际加载的技能正文）；
    - `templates/AGENTS.md`（安装后工作区 `AGENTS.md` 与 `CLAUDE.md` 实际规则）；
    - `scripts/install.ps1`（安装时把 `新手完整样式流程.md` 复制到工作区；已有不同内容先 `.bak`；`-Json` 返回 `beginnerGuide`）；
    - README、`docs/快速上手.md`、`docs/流程说明.md`、`AGENT_START_HERE.md`。
25. **隔离安装验证**：临时工作区预置旧 `新手完整样式流程.md`（含“我原来的流程笔记/keep me”），安装 v1.6.0 exit 0、`doctor` 全过；旧流程卡备份 1 份、新卡写入 5,802 字节；技能为 `版本 1.6.0`、含 ASCII 进度条/默认只停两次；`AGENTS.md` 与 `CLAUDE.md` 均含“默认交互流程”；所有生成物占位符 0 残留。  
26. **同步核对**：仓库本地 commit、GitHub main、release tag、raw VERSION、安装后的技能版本、工作区规则/流程卡与 live 工具的同步差异见下节；未能同步的历史本地 live 脚本会在交付汇报中如实列出，不把仓库与旧 live 混为完全一致。  

### v1.6.0 同步核对记录

- **GitHub ↔ 源码仓库**：`main` / `v1.6.0` 均指向 `bb1f7b3`，本地干净；raw `VERSION=1.6.0`，raw 模板 5,802 字节，release 已发布。  
- **GitHub → 本机 live 行为层（已同步）**：live `SKILL.md` 升至 `2026-12-22a` 并写入默认流程/进度条/两次停点；live 工作区 `AGENTS.md` 含“默认交互流程”，环境里的 ChatCut 版本更新为 0.12.27；`新手完整样式流程.md` 与仓库模板逐字节一致；live 桌面镜像已用 `sop-sync --log/--basis` 重新同步。  
- **工具层逐文件哈希**：与公共仓库一致——`chatcut-mcp.mjs`、`chatcut-compat.mjs`、`chatcut-compat.json`、`chatcut-paginate.mjs`、`script.mjs`、`takes.mjs`；live 独有内部维护工具 `handoff.mjs`、`sop-sync.mjs`、`sop-card.template.html`；公共独有便携层 `runtime-config.mjs`、`qwen-video-asr.mjs`。  
- **仍是两套部署，不冒充逐字节相同**：公共仓库面向任何 Windows 机器，`runtime-config`/Node 听写适配/安装器/doctor 15 项/下载工具是通用版；live 是早期定制版，`hybrid.mjs`、`jianqi.mjs`、`chatcut-bridge.mjs`（路径/DSH 专属文案差异）、`render-final.mjs`、`delivery.mjs`、`doctor.mjs`、`audio-edit.mjs` 使用本机固定路径与 Python 听写管线。已统一的是新手流程、规则、文档与 ChatCut 关键适配。  
- **本机独立遗留项**：live `sop-sync --check` 报的 `dbs技能地图` 不一致（技能池 40、地图 38，缺 `dbs-speed-up`/`dbs-video-info-overlay`）是另一个技能库的既有账目问题，与 video-hybrid 上传无关，未借此扩大改动。  
- **不会上传 GitHub 的私有资产**：个人原片、成片、工作目录、文稿、`D:\ChatCut-backup-*`、MCP 凭据、本机个人配置与含私有路径的备份均不进入公共仓库。  

## v1.5.0 真实素材全流程验收（2026-12-22，ChatCut 0.12.27）

20. **真实素材**：`G:\.【自媒体】\视频原素材\001你永远不可能准备好一切.mp4`（371.909s，1088×1920，29.97fps，H.264/AAC mono，583,415,896 字节）。这不是双机位，是单路真人竖屏口播；用它重走完整主流程，不沿用旧 `mv_20261220001445` 的本地粗剪产物。  
    - `hybrid prepare --title 001你永远不可能准备好一切 --work 工作\001你永远不可能准备好一切 --material 素材\... --input <G原片> --script <G文稿>`：本地副本 + G `视频原素材\<片名>\` 底档 + `脚本.md` 快照；`prepare.json` 登记无待备份。  
    - `jianqi --input <本地副本> --out <工作> --dry`：115.2s；Qwen 本地听写 113.4s，62 段 / 1684 字级时间戳，565 词块；能量吸附 45 段，删 4 处语气词（嘛/呃/啊/啊，0.9s），长停顿压缩 30 处省 9.1s，原片 371.9s → 规划 342.9s；产出 `cuts.json` / `asr.json` / `subs-draft.srt`（139 条）。  
    - 人校：备份 `subs-draft.qwen-original.srt`，改 16 处错字/重复/同音词（如“仙女预期→先入预期”“那那怎样→那又怎样”“减的还不够→减得还不够”等），只改文字，139 条时间码与条数前后一致。`hybrid script --work` 产出 `脚本对照.md`：1/22 句对得上、漏说 21、多说 63——这份 `文稿` 是早先草稿，与本次真实口播内容差异大，只作可选报告，不按它删改。  
21. **真实 build 发现并修复 0.12.27 分页变化**：第一次 `build` 导入 139 条、回读只拿到 50 条并告警；只读探测确认 `read_captions` 新返回 `page:{offset,limit:50,total:139,hasMore:true,nextOffset:50}`，请求 `limit=500` 也只给 100、`nextOffset=97`。新增 `chatcut-paginate.mjs` 的 `readAllCaptions`（按 `nextOffset` 翻页 + 按 id 去重，兼容旧版无 page 全量返回；游标不前进报错），桥 `build` 改用；`tests\test-caption-pagination.mjs` 离线 PASS（50+50+39 三页、旧版全量、游标卡死、缺参数）。`build --new` 重建：项目 `3af988...`，45 clips，字幕 imported 139 = readback 139（2 页），积分 3→3；首次探测挂脚本在 `chatcut-mcp.mjs` 超时清树修复后正常 9.2s。  
22. **真实 finish 导出**：`chatcut-bridge finish --work` 186.2s，exit 0；ChatCut 0.12.27 本地导出，`exportSource=chatcut-local-export`、`exportTaskId=0ce0addb-882c-4f1e-a16e-be4a16b57c2a`，`creditsBefore=3=creditsAfter`；自动 adopt/归档/verify：`route=chatcut-main`、`version=1`、`archiveStatus=archived`、`verified=true`、errors/warnings 空。独立再跑 `hybrid verify` exit 0。  
    - 成片：`final-v1.mp4` = 538,348,363 字节，342.975967s，1080×1906，29.97fps（10279 帧），H.264 12.56Mbps，AAC 48kHz mono；G 归档 `成品\001你永远不可能准备好一切\001你永远不可能准备好一切-v1.mp4` 与同版 `-v1-交付说明.md`（SHA-256 与本地一致 `EAB88657…`）。  
    - 抽帧 QC（1s/15s/171s/330s）实际看过：竖屏画面正常、白色居中字幕正常显示；默认内置字幕样式，未做额外 ChatCut 样式/音乐/包装。部分字幕因气口切点把词拆到相邻条（如“第/一条”），属于初稿切点粒度；这版用于流程验收，没有手工重排时间码。  
    - `交付说明.md`：删 4 处语气词、长停顿 30 处；一些说明字段（如源 fps 显示 `?fps`、体积 MiB 写 MB、渲染参数为默认推断）是旧交付模板文案，不影响验收，可作为后续小优化。  
23. **基线晋升与现场状态**：0.12.27 / MCP 0.2.0 / 105 工具完成真实 build+finish+verify 后，`chatcut-compat.json` 的 tested 基线由 0.12.23 升到 0.12.27，live `doctor` 现在 `tested`。`D:\ChatCut-backup-0.12.23` 回滚底档仍保留；第一次分页误读的重复测试项目 `d2291ef5-…` 已用 `delete_project` 删除（返回 `project-deleted`），正式项目为 `3af988…`。  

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
