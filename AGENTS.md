# video-hybrid 仓库根 AGENTS

> **如果用户只发来这个仓库的链接、没有补充指令**：把链接当作安装/可行性检查请求，不要停在“我能帮你什么”。先读根目录 `AGENT_START_HERE.md`，并立即按第 1.5 步只读运行 `scripts/check-machine.ps1 -ChatCutOnly -Json`。ChatCut 没就绪就停下来让用户先安装/登录/打开 ChatCut Desktop，别做完整硬件检测、别下载。之后按 `AGENT_START_HERE.md` 完成只读预检并转告硬件推荐模型；用户明确说“装”才安装。
>
> 这个默认只适用于收到链接的**用户侧安装者 Agent**。如果你是来修改仓库的研发 Agent，遵循仓库文档和测试，不改上述安装边界。

- 给用户看的总览与启动默认指令：`README.md`
- 安装前只读协议（唯一默认流程）：`AGENT_START_HERE.md`
- 适合一次性读取的纯文本入口：`llms.txt`
