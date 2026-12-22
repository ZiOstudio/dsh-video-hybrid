# ChatCut 更新了怎么办？

ChatCut Desktop 会自动更新。本套件不改它的更新设置，但会把“更新后还能不能安全剪”变成每次开工前的一次**零积分只读体检**，而不是等剪到一半才报错。

**更新进行中也安全**：如果体检正好撞上 ChatCut 自动更新/重启，MCP 初始化默认 30 秒超时（doctor 20 秒），超时会清理本次拉起的整棵子进程树并报“可能正在更新，请稍后重试”，不会让安装器或命令一直挂着。ChatCut 更新完成后重跑即可。

## 自动怎么应对

每次运行 `chatcut-bridge.mjs build / finish / dual`，在创建项目、上传、导出之前，会先做 `chatcut-compat.mjs`：

1. 从 `%APPDATA%\ChatCut\chatcut-mcp.cmd` 读当前 **ChatCut 应用版本**（当前实测基线 `0.12.27`）。
2. 启动本地 MCP，`initialize` 后 `tools/list` 检查 **12 个必需工具**是否都在：
   `create_project / push_asset / edit_item / edit_captions / read_captions / read_project / manage_timelines / edit_track / analyze_multicam_sync / export / track_progress / read_billing`
3. 调两个只读探针（不花积分、不上传素材）：
   - `read_billing`：必须返回对象且有数值 `availableCredits`（积分前后核对靠它）；
   - `list_projects`：必须返回含 `projects` 数组的对象。
4. 对照 `tools/video/chatcut-compat.json` 里本版本实测过的记录（`0.12.27` / MCP `0.2.0` / 105 工具），给出三种结果：

| verdict | 含义 | 套件行为 |
|---|---|---|
| `tested` | 版本和探针都与实测一致 | 正常继续 |
| `untested-version` | ChatCut 更新过，但必需工具与只读探针全过 | 打印警告，**继续**；在 `chatcut-build.json` / `chatcut-result.json` / `chatcut-dual.json` 的 `chatcut` 块记录本次 app/MCP 版本、探测结果 |
| `incompatible` | 缺必需工具、`read_billing` 或 `list_projects` 形状变了、MCP 连不上 | **在创建/修改项目或导出之前停手**，不花积分；只读复现：`node tools\video\chatcut-bridge.mjs doctor`；安装体检 `doctor.mjs` 同样会失败并提示 |

`doctor.mjs` 也会做同样的只读检查，并显示 `verdict / app 版本 / MCP 版本 / 工具数 / 说明`。它只读、不改 ChatCut、不自动降级更新、也不自动回滚。

## 用户 / 维护者下一步

### 1. `tested` 或 `untested-version`（工具全、探针过）

- 可以继续剪。首次遇到新版本，先拿一条短片或双机位小样走一遍：建项目 → 字幕 → 本地导出 1080p → `finish` → `verify`，确认 `creditsBefore == creditsAfter`、成片、归档都对。
- 如果一切正常，把 `tools/video/chatcut-compat.json` 的 `testedAppVersion / testedMcpServerVersion / testedToolCount / testedAt` 更新为新实测记录并发布新版（这样下一个用户不会一直看到警告）。
- 若过程中某个工具报错、返回结构变了、积分异常：**先停**，保留 `doctor` 的 JSON 输出、`chatcut-result.json`、当前版本号与复现步骤；不要反复点导出/生成。

### 2. `incompatible`

- 不要绕过检查去手改 `chatcut-result.json` 或硬跑导出；先在 ChatCut 里确认版本是否刚升级完、重开一次 Desktop、再跑 `chatcut-bridge.mjs doctor`。
- 输出里的 `missing` 指出缺了哪些工具；`probes` 指出是 `read_billing` 还是 `list_projects` 的返回形状变了。
- **临时回滚**：如果更新前备份过整个 ChatCut 应用目录（例如 `D:\ChatCut-backup-0.12.23`），先关 ChatCut，把当前安装目录改名保留，再把备份复制回原路径；启动后确认版本，必要时先断网/暂停自动更新，避免再次被升级。不要删用户数据目录 `%APPDATA%\ChatCut`。
- **更新还没落地/正在重启**：若报 `ChatCut 本地 MCP 初始化失败/超时……可能正在自动更新`，先等 ChatCut 更新完成、重新打开 Desktop，再跑 `doctor`；不要在更新中途反复重试写项目。探针本身没有副作用。
- **等适配**：维护者按新版工具更新 `chatcut-compat.json`，必要时改 `chatcut-bridge.mjs` 的调用；`tests/test-chatcut-compat.mjs` 覆盖 tested / untested / 缺工具 / 账单形状变化 / 列表形状变化。`tests/README.md` 也明确要求更新 ChatCut 后先小样实测再改版本清单。

## 为什么不是“检测到新版本就一律拒绝”

ChatCut 更新常常是加工具、改 UI，不影响我们用到的 12 个工具；一律拒绝会让用户白白停摆。反过来，仅凭版本号相等也不能证明接口没坏，所以在版本之外还检查必需工具和真实只读返回形状。**版本不同 + 工具/探针全过 = 警告继续；工具或契约坏了 = 写入前拒绝。** 版本没变但接口悄悄变了，也会被探针抓住。

## 这套机制不做什么

- 不自动升级/降级 ChatCut，不改它的更新渠道或设置。
- 不自动上传错误日志、素材或账号信息。
- 不保证 `untested-version` 的小众功能一定完全兼容；它表示“核心必需接口过检”，最终以一条真实小样导出为准。

## 0.12.27 实测遇到过的一处真实变化：字幕回读分页

`read_captions` 在 0.12.27 不再一次返回全部卡片：默认 `limit=50`，请求更大也只给 100 条，并返回 `page: {offset, limit, returned, total, hasMore, nextOffset}`。旧桥只读第一页，把一个 139 条字幕的项目误报成“读回 50 条”。现在 `chatcut-paginate.mjs` 的 `readAllCaptions` 会按 `nextOffset` 翻完（同时兼容没有 `page` 的旧版一次全量返回），回读 139 条与导入一致；离线测试覆盖 50/50/39 三页、旧版全量、游标卡死报错。**探针能发现必需工具还在、账单/项目接口正常，但发现不了某个工具的分页行为变化——所以 `untested-version` 仍要跑一条真实小样。**
