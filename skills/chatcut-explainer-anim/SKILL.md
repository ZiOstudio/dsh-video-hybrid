---
name: chatcut-explainer-anim
description: 给已录好的口播/讲解视频做「讲解动画插片」：读字幕或口播稿，挑真正值得演的概念点，用纯 SVG/CSS/JS 写生动活泼的火柴人概念动画，经 ChatCut Desktop 原生 MG 全屏插入原视频并保留原口播声。用户说「加讲解动画 / 做讲解动画 / 做概念动画 / 火柴人动画 / 给口播配动画 / 把这段概念演出来 / 给视频加动画插片」时使用。也可作为 video-hybrid 的第 5 步 5b（默认开启），由视频流水线在切点定稿后调用。需要本机有 ChatCut Desktop、能连接其本地 MCP 的 Agent、Node.js；不需要 ChatCut 积分、不需要 AI 生成、不需要 Playwright 渲染器。
---

# ChatCut 讲解动画（chatcut-explainer-anim）

> 独立可分享技能 · 版本 {{VERSION}} · Windows · 原生 ChatCut Motion Graphic（MG）路线
> 一句话：**把一句话里真正的概念“演”出来，整屏切到不透明动画数秒，原口播声继续；完成后交回 ChatCut 让用户继续包装/审片。**

你不需要整套 `video-hybrid` 也能用本技能。前提是已有一个 **ChatCut Desktop 里可用的口播项目**（原片/切点/字幕已做好，或至少时间线已摆好）和最终字幕/时间戳。若用户还要从原片听写、切气口、包字幕、归档，那是 `video-hybrid` 的活；本技能只管动画插片这一层。

---

## 0. 红线与边界（先读）

- **只画概念动画，不做大字卡。** 放大文字、淡入淡出标题、花字卡片、模板贴纸 **不是** 讲解动画；用户明确否掉过这类东西。必须用角色动作、物件、空间位置变化把概念演出来。
- **全屏不透明 C 类插片** 3–8 秒；不是半透明 HUD 叠加，不要求透明通道。
- **ChatCut 点数零消耗**：只用外部 Agent 经本地 MCP 做本地操作和本地导出。禁止内置 ChatCut Agent 对话、AI 生成（图片/视频/配音/音乐）、云导出、4K/8K、透明 ProRes 单独导出、X 连接器；不要触发转录。
- **原口播不动**：MG 只出画面、无音轨；不要把原声音轨静音、替换或重录。MG 是上层视频轨的不透明整屏插片，放好本段立即切回人像。
- **不移动/删除动画源文件**：ChatCut 的 MG 链接源 HTML；推入项目后不要把当次 `animations/` 或本技能的 `library/` 移走。
- **不承诺一遍必过/一键无人工。** 每段新概念都要你现场写、抽帧看、修；首版做完要让人审。你的审美和技术判断就是交付质量的一部分。
- 本包 **不含听写/剪辑/转码/发布**；那是主流程工具的事。需要视频转码或抽音频时用用户已有工具，不要另造一个渲染器。

---

## 1. 检查环境（失败就停，不要绕过）

1. **ChatCut Desktop 正在运行且已登录**，本地 MCP 启动器在 `%APPDATA%\ChatCut\chatcut-mcp.cmd`（或环境变量 `CHATCUT_MCP_CMD`）。不在运行：请用户打开；未登录：请用户自己登录，不要问账号密码。
2. Node.js 可用（`node --version`；本包脚本只用 Node 内置模块，无 npm 依赖）。
3. 自带客户端：`<SKILL>/scripts/chatcut-mcp.mjs` 导出 `createChatCut` 与 `extractJson`；`<SKILL>/scripts/anim-insert.mjs` 是落位/回读工具。`<SKILL>` 指本 SKILL.md 所在目录，安装后通常在 `%USERPROFILE%\.agents\skills\chatcut-explainer-anim`。
4. 本地 Chrome 可选但强烈建议装好（用于写动画时空渲染抽帧）：默认 `C:\Program Files\Google\Chrome\Application\chrome.exe`；没有 Chrome 可跳过本地抽帧，用 ChatCut `preview_timeline` 抽帧检查，但会更慢。
5. `ffmpeg`/`ffprobe` 可选（导出后抽真实成片帧/验证音频）；不安装也能完成落位。

工具自检：`node "<SKILL>\scripts\anim-insert.mjs" help` 应打印用法。不要调用任何 ChatCut 积分消耗工具。

---

## 2. 先搞清楚“最终时间线”

所有帧号、秒数都以 **ChatCut 项目当前时间线**为准，不是原素材时间。

- 已有 `video-hybrid` 工作目录时：读 `<工作>\chatcut-build.json` 里的 `projectId / timelineId / fps / width / height / totalFrames`（脚本会自动读），字幕 `subs-draft.srt` 已在该时间线；若有 `cuts.json` 和 `asr/qwen-chars.json`，按保留区间把原始字级时间映射到成片时间。
- 独立使用时：用你已连接的 ChatCut MCP 读取目标项目元信息，把 `projectId / timelineId / fps / width / height / totalFrames` 写进 `animations.json` 的 `chatcut` 字段。查询可参考：
  ```js
  import { createChatCut, extractJson } from 'file:///<SKILL>/scripts/chatcut-mcp.mjs'
  const cc = await createChatCut({ clientName: 'explainer-anim', timeoutMs: 180000 })
  const proj = extractJson(await cc.call('read_project', { projectId: '<projectId>' }))
  console.log(JSON.stringify(proj, null, 2))   // 找项目名、activeTimeline、fps、宽高、durationFrames 等
  const bill = extractJson(await cc.call('read_billing', {}))
  console.log(bill.availableCredits)
  await cc.close()
  ```
  字段名随 ChatCut 小版本可能变：以实际 `read_project` 返回为准。总帧数也可由 `Math.round(时长秒 × fps)` 估算，但应尽量取项目回读值。
- 帧换算：`startFrame = round(startSec × fps)`，`durationFrames = round(时长秒 × fps)`。29.97fps 下 8 秒 ≈ 240 帧（8.008s）。
- 用户如果在 ChatCut 里改了切点/裁剪了前半段，旧帧位就失效：重新从当前时间线/字幕算。不要假设旧定位还准。
- 动画 `animations.json` 的 `startFrame/durationFrames` 是目标时间线绝对帧；脚本不替你移动现有人像片段，所以选点必须在最终时间线已稳定后定。

**素材提取建议**：读全片最终字幕；若想做精准动作对齐，尽量拿字级时间（`cuts.json + qwen-chars.json` 或别的字级 ASR）。只有 SRT 也能做：把关键动作放在相关 cue 的起点/中段，不必硬等不存在的字级数据。

---

## 3. 选题：挑 3–4 个“值得演”的概念

默认每片都做（调用方说“这条不要动画/素净纯口播”才不做）。按以下规则：

- **数量**：1 分钟以内约 1–2 段；3–5 分钟约 3–4 段；6–10 分钟约 4–5 段。宁少勿滥；整片动画覆盖一般不超过 10–20%，给观众留呼吸。
- **优先选**：抽象概念/机制、数字或零成本/成本对比、步骤清单、因果或递进、“问题→对抗→解决”的转折、需要记忆的比喻、会让人“看到就懂”的反差。开场前 30 秒可挑一个钩子，但片头不要立刻盖人；片尾前留口播收束。
- **不选**：寒暄、纯过渡、专有名词堆砌、没有动作可演的法律免责/细微条件、需要长篇读字才能理解的句子。别为了凑数把每句都做成动画。
- **一段只演一个核心动作线**：主语（谁）+ 欲望/阻力 + 动作变化 + 结果/余味，能一句话讲清。可复用母版语法但不能只换字：画面元素和时间动作要真为新概念重排。
- **锚点**：关键事实出现的那一两个词上发生“可见变化”（盖章、台阶落成、拳头命中、按钮点亮）；装饰性结构可提前约 0.1–0.25s（≈3–6 帧）让人眼准备好。不要晚于词；晚会让观众先听到结论再看原因。
- **时长**：每段 3–8 秒。包含：入场/铺垫 → 2–4 个节奏拍 → 高潮 → 余味定格（约 0.5–1s）。不要快速闪过无停顿，也不要 5 秒无变化。

### 常见概念 → 可演的动态
| 口播概念 | 不要做 | 可以演成 |
|---|---|---|
| 条件永远凑不齐/完美主义 | 列 TODO 字卡 | 一个角色逐项盖章、越堆越多压垮他，门始终关着 |
| 低成本试错/小步行动 | 写“成本低” | 每跳一次脚下长出台阶，越做越高，顶上星星从暗到亮 |
| 用行动打败恐惧 | 黑底白字“别怕” | 墨色恐惧怪越退缩越大，角色蓄力、出拳爆星，怪物漏气散掉，门露出 |
| 先做再完美/三步启动 | 编号列表 | 疑虑气泡被戳破，三个按钮依次点亮，拍立得/纸飞机/主角挥手 |
| 积累复利 | 上升折线数字 | 每投入一次积木长高/种子抽枝，前后状态夸张对比 |

上表只是思维示例，不是限制；同一个概念可以换更好的比喻。不要四段全是同一构图。

---

## 4. 写动画：ChatCut 原生 MG 的作者规范

### 4.1 文件
- 每段一个自包含 HTML：放在本次工作目录 `animations/<id>-<slug>.html`。从 `<SKILL>/library/` 里最接近的一份 **复制到工作目录再改**，不要改技能 `library/` 里的母版。
- 纯 HTML + CSS + 内联 JS 或 ES module；**无外链图片/字体/脚本/网络请求/第三方库**。字体用系统字体：`"Microsoft YaHei","Noto Sans SC","Source Han Sans SC",sans-serif`（仓内母版已带）。
- ChatCut 把模块导出的 `mount({root,...})` 挂起并调用 `render`。沿用母版契约：
  ```js
  export default function mount({ root }) {
    // 取元素、建粒子、写确定性 render({ timeSeconds })
    return { update() {}, render, dispose() {} }
  }
  ```
  必须能任意时间跳转：所有位置/透明度/颜色由 `timeSeconds` 纯函数算出。**不要用 Date.now()/Math.random()/requestAnimationFrame/setTimeout 驱动画面**；不要依赖上一步状态累积。
- 母版还带本地预览钩子：URL 加 `?__preview=1&t=1.23` 会直接渲染该时刻，用于 Chrome 截图（ChatCut 导入不带参数不触发）。
- ChatCut MG 源上限约 100,000 字符；宁精不臃肿。脚本大小几十 KB 正常。多个模型/网络加载不需要。

### 4.2 固定风格（用户已验收）
- **Canvas**：竖屏 `viewBox="0 0 1080 1920"`，`preserveAspectRatio="xMidYMid slice"`；底色奶油纸 `#f7efd9` + 极淡点阵；浅底，不要黑底霓虹，不要高饱和渐变电商风。
- **墨线**：主墨黑 `#1c1a17`，圆头圆角粗线（角色肢体约 15px、轮廓 12px）。主强调亮黄 `#ffc93c`；辅助珊瑚 `#ff9a82`、天蓝 `#7fd4ff`、淡紫 `#a78bfa`、草绿 `#79c98b`。一屏最多一个主强调 + 一个次强调。
- **主角**：圆头、粗墨线、黄围巾火柴人（library 四份已实现）；脸有表情切换（normal / worried / determined / happy / strained 等）。手/臂用两段 IK；腿用两段折线；围巾尾巴、汗滴、星星是次级动作。要可爱、有弹性、带一点自嘲；不要恐怖、暴力血腥、成人暗示、品牌 logo。
- **字**：动画里的中文是道具的一部分（标签、门牌、按钮…），不是字幕墙。每段大字少而精，必须熟读；禁止成段文字。
- **层级**：底纹/色晕 → 场景道具/机器 → 怪物/压力物 → 主角 → 前端特效/彩纸 → 文字在所属道具/特效里。全屏不透明。

### 4.3 运动原则（让画面“活”但不乱）
- **预备 → 动作 → 跟随/回弹 → 停顿**；入场用 `easeOutBack`/弹性，大动作 0.4–0.8s，微弹 0.1–0.25s；物体落地要回弹一次，情绪切换要有过渡帧而不是瞬间换脸。
- 主体动作要大而清楚：跳跃有腾空 + 离地阴影变小；挥拳有蓄力/速度线/命中爆星；怪物变大要挤压空间；按钮按下有下压回弹/光环。次级动作（围巾随情绪波浪、汗滴飞、星星转）让静止时也活。
- 同时只让一个主事件抢眼；背景粒子稀疏辅助，不要整屏闪。每个关键结果至少稳稳停 0.6–1s 让观众看清。
- 每段结束必须“完成了一个变化/余味”再硬切回人像；不要在动作半空切断。别依赖音效或配音，静音也要看得懂。

### 4.4 本地抽帧自检（必做，没 Chrome 也得走 ChatCut 检查）
PowerShell 示例（路径按实际改）：
```powershell
$d = "D:\your-work-dir"
$html = ((Join-Path $d 'animations\c3-fear.html') -replace '\\','/')
$out = Join-Path $d 'qa\c3_t_5.14.png'
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' --headless=new --disable-gpu --hide-scrollbars --no-first-run --window-size=1080,1920 --force-device-scale-factor=1 --screenshot="$out" "file:///$html`?__preview=1&t=5.14"
```
按每段挑 12–25 个时刻：入场前/入场中、每个落点与回弹、情绪变化、高潮命中/结果、余味末帧。拼成 contact sheet 或逐张读图；**真的看画面**。找并修：
- 肢体断开/穿模/手没碰到道具/头与身体错位；角色出框或关键文字被裁切/重叠；
- 文字太小、遮挡关键动作、事件太快或结束死气沉沉；
- 所有静止帧都一样（说明没动）、或者跳帧式瞬移；
- 风格漂移（大字卡、花哨渐变、和母版不同语言）。
修完重拍那些关键帧，直到你愿意把它给用户看。注意读图时缩略图小，关键帧要放大看原图确认文字/肢体。

---

## 5. 写入 `animations.json`

放工作目录（或在 `--plan` 指定），UTF-8 JSON：

```json
{
  "version": 1,
  "hideCaptions": true,
  "chatcut": {
    "projectId": "<已有 ChatCut 项目 id>",
    "timelineId": "<目标时间线 id>",
    "fps": 29.97,
    "width": 1088,
    "height": 1920,
    "totalFrames": 10279
  },
  "covers": [
    {
      "id": "c3",
      "label": "用行动打败恐惧",
      "assetName": "讲解动画 · 一拳打散恐惧乌云",
      "html": "animations/c3-fear.html",
      "startFrame": 4892,
      "durationFrames": 240
    }
  ]
}
```

- **有 `chatcut-build.json`（video-hybrid 工作目录）时可省略 `chatcut`**；没有它时 `chatcut` 必填。`html` 相对工作目录或绝对路径；不要用未替换的变量。
- `startFrame`/`durationFrames` 优先；也可写 `startSec`/`durationSec`，脚本按 fps 四舍五入。帧位建议自己算清楚并记录口播锚点（可在 `label` 写清）。
- 区间不能重叠、不能越界；时长建议 3–8 秒（脚本超出 2.9–8.2s 会 warn，不硬拒但你需要理由）。
- `hideCaptions` 默认 `true`：插入范围的字幕卡会被隐藏，避免白字幕压在浅底动画上。若用户明确要字幕保留，才传 `--keep-captions` 或设 `false`，并考虑调字幕位置/颜色避免冲突。
- `id` 字母数字 `_-`，短稳定；`assetName` 是 ChatCut 资产显示名。

先验证计划（不连 ChatCut 不改任何东西）：
```powershell
node "<SKILL>\scripts\anim-insert.mjs" apply --work "<工作目录>" --dry-run
```

---

## 6. 推入 ChatCut、自检与交付

### 6.1 落位（必须让人知道你在改哪个项目）
```powershell
node "<SKILL>\scripts\anim-insert.mjs" apply --work "<工作目录>"
```
脚本会：读 `read_billing` 基线 → 对每段 `push_asset(type:"motion-graphic", width, height, duration)` → 确保有 V2 类型的「讲解动画」轨（没有就创建）→ `edit_item adds` 逐段落位 → 读全部字幕卡并隐藏与区间重叠的卡 → 读积分 → 写 `<工作>/animations-state.json`。打印 `ok:true` 且 `creditsBefore===creditsAfter` 才算落位成功。出错：保留输出，不要盲目重跑导致重复项；查错误/清理后重来。

**首次 apply 限制**：若已有 `animations-state.json`，脚本拒绝再次 apply。改版/重贴属于高级处理：由 Agent 用 MCP 检查旧 item 后 `edit_item` 更新/删除并手动同步字幕隐藏状态，或在新项目重来；不要直接删 state 文件重跑造成重复动画。

### 6.2 回读和抽帧验证（必须）
```powershell
node "<SKILL>\scripts\anim-insert.mjs" check --work "<工作目录>" --render
```
它只读：验证 state 与目标项目/时间线一致、每段 item 在时间线的精确区间与类型、可见字幕没有与任何动画重叠、抽查每段 start-4/入场/中间/end-4/切回后共 20 帧原生渲染、打印当前积分。**必须 `ok:true`、errors 空、`frames R/R rendered` 全过。** 若看真画面：可另用 `preview_timeline` 的 `viewerFrames` 取关键帧保存（如首帧/动作/高潮/末帧/切回人像）自己读图；不能只凭工具成功不抽帧。

### 6.3 交回用户（不要擅自下一步）
- 落位+自检后停下，告诉用户：在哪个 ChatCut 项目/时间线新增了什么；每段约几分几秒、几秒长；多少条重叠字幕已隐藏；积分前后值；请他在 ChatCut 直接播放/包装。若在 `video-hybrid` 流程里，这发生在第 5 步内部的 5b，完成后仍报 `5/8` 并告知第 6 步轮到他。
- 导出只在用户说“可以导出/调好了”或调用方明确授权时进行：`video-hybrid` 用 `chatcut-bridge finish`；独立用户用 ChatCut Desktop 本地导出 1080p 或调用方已有导出流程。导出后建议从成片 MP4 抽每段前后帧核对动画确已烘焙、切回人像及字幕恢复；可对每段运行 `ffmpeg -af volumedetect` 确认非静音。没有导出证据不要声称成片已含动画。
- 若用户问和模板/音乐冲突：音频轨不受影响；动画段内别让新增全屏模板/字幕盖上来；改切点需让 Agent 重核。

---

## 7. 常见问题排障

| 现象 | 原因/处理 |
|---|---|
| `缺目标项目元信息` | 将 `chatcut` 元信息写进 `animations.json`，或检查 `chatcut-build.json` 是否存在/有效 |
| `ChatCut 工具 ... 失败` / 超时 | 确认 Desktop 运行已登录；启动器路径；重试一次；仍失败让用户处理登录/更新，不要改走云 |
| `push_asset` 返回 validation 警告/失败 | MG 源语法错误/用了外部资源/过长/不支持的写法；本地 Chrome 能不能打开？先自检再重试；保留原始错误 |
| `check` 找不到 item / overlap | 用户在 ChatCut 删/挪了项，或动画没真正落位；回到 ChatCut 检查 V2 轨道/重贴，不要伪造通过 |
| 字幕被隐藏太多/太少 | `hideCaptions` 与范围重算；`check --render` 的 `visibleOverlaps:0` 必须满足；不要恢复到动画上 |
| 积分变化 | 立即停止；误触了付费功能？查账单，不要继续消耗积分操作 |
| 源 HTML 改了但画面没变 | 以 `check --render` 抽帧为准；必要时重新推资产/重建项目。不要只改硬盘就宣称项目已更新 |
| 用户要改动画内容/时间 | 在 HTML 里改并重新抽帧；首版工具不自动覆盖已有项目投放，需 MCP 清理旧项/重新落位或用新项目，然后重跑 check |

---

## 8. 文件与许可

- `scripts/anim-insert.mjs` — 落位/回读/预览验证的唯一工具；`apply` 修改指定 ChatCut 项目并写 state；`check` 只读。
- `scripts/chatcut-mcp.mjs` — 轻量 ChatCut Desktop 本地 MCP 客户端（Node 内置模块）。
- `scripts/chatcut-paginate.mjs` — 字幕分页读取辅助。
- `library/concept-ready.html` — 条件越堆越高→被压垮→只伸拇指；`concept-trial.html` — 每次行动长台阶托起进步星；`concept-fear.html` — 一拳打散恐惧乌云，露“开始”门；`concept-three-start.html` — 戳破疑虑→先拍/先发/先露脸三按钮。**参考母版，不是填空模板**：复制后为新概念重新编排动作/道具/时间。
- 方法思路参考开源项目 [iart-ai/motion-skills](https://github.com/iart-ai/motion-skills)（MIT）的 `talking-head-b-roll`、`animation-principles`、`motion-art-direction`、`javascript-animation` 等；本包脚本与四份 SVG 动画为本项目原创实现，未捆绑需 Playwright 的 iart 渲染器。详见 `references/ATTRIBUTION.md`。
- 许可：MIT（随包 LICENSE）。在真实全片实测过：ChatCut Desktop 0.12.27 / MCP 0.2.0，外部 Agent 本地 MCP，免费账号本地导出 1080p，积分不变。其他版本界面/字段可能漂移，先以只读检查和小样确认。
