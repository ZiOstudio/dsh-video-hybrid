# tools/video/asr —— 本地听写引擎适配层

- `discover.mjs`：只读盘点本机已有引擎（qwen3 / whisper-cpp / faster-whisper），输出 `engines[].available/reason`，不下载不修改。
- `contract.mjs`：统一输出契约 `{engine, provider, capabilities, language, text, segments[].words[]}` + 校验 + 段级降级分块。
- `index.mjs`：`transcribeAudio()` 唯一入口，选择引擎、调适配器、验收结果；无可用引擎直接报错，绝不触发 ChatCut 转录。
- `qwen3.mjs`：默认方案，包装现有 `../qwen-video-asr.mjs`；真实全流程验证过的引擎。
- `whisper-cpp.mjs`：复用已有 whisper-cli/whisper-cpp + ggml/GGUF 模型；解析 JSON token 时间戳，缺 token 时降级段级并标记。
- `faster-whisper.mjs` + `faster_whisper_worker.py`：复用已有 Python `faster_whisper` 包 + 本地 CTranslate2 模型目录；不 pip install、不联网下载。

配置/环境变量见仓库 README「本地听写引擎」；变更文件时同步更新本文件与 `AGENTS.md`。
