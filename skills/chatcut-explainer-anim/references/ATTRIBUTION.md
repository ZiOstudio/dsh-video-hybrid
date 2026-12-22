# Attribution / 来源说明

本目录 (`chatcut-explainer-anim`) 的代码和 SVG 动画为本项目原创实现，随仓库采用 MIT License（见根目录 `LICENSE`）。

方法与创作原则受到以下开源项目启发，本包**没有复制它们的源代码**，也不需要安装它们即可运行：

- **iart-ai/motion-skills** — https://github.com/iart-ai/motion-skills — MIT License。
  - `talking-head-b-roll`：A人像/B透明叠加/C全屏覆盖节奏、C 约 3–8 秒、按口播词定时、原口播不停。
  - `animation-principles`：预备/缓动/跟随回弹/次级动作。
  - `motion-art-direction`：先定运动语言与克制、整体美术方向。
  - `javascript-animation` / `explainer-video`：零素材代码动画、概念可视化与质量意识。

实现差异：上游这些技能主要使用 JavaScript canvas + Playwright/ffmpeg 等自行渲染；本项目改为纯 SVG/CSS/JS 确定性时间函数，由 **ChatCut Desktop 原生 Motion Graphic** 渲染、`anim-insert.mjs` 经 ChatCut 本地 MCP 落位，因此不要求 Playwright 渲染器，且没有使用上游的任何素材。若你希望使用 iart 的完整方法库，可自行从上游仓库安装其 MIT 技能。

其余运行时：ChatCut Desktop 为使用者自行安装的第三方软件，本包仅通过其本机 MCP 操作，不包含或再分发 ChatCut 程序。
