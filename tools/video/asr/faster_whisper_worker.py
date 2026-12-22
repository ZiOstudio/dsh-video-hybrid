#!/usr/bin/env python3
# faster_whisper_worker.py —— 已有 faster-whisper Python 包的本地桥（不安装依赖、不下载模型）
# [INPUT]  --python 已有解释器调用；--input 16k 单声道 wav；--model 本地 CTranslate2 模型目录；--out 输出 JSON；--language zh；--device auto/cpu/cuda；--compute auto/int8/float16
# [OUTPUT] 纯 JSON：{engine:"faster-whisper",language,duration,segments:[{start,end,text,words:[{word,start,end,probability}]}]}
# [POS]    tools/video/asr/faster-whisper.mjs 的子进程；只复用已装好的 faster_whisper 包和本地缓存/模型目录。
# [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
import argparse
import json
import sys


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True)
    p.add_argument("--model", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--language", default="zh")
    p.add_argument("--device", default="auto")
    p.add_argument("--compute", default="auto")
    a = p.parse_args()
    try:
        from faster_whisper import WhisperModel
    except Exception as e:  # noqa: BLE001
        print("faster_whisper 包不可用: %s" % e, file=sys.stderr)
        return 3
    dev = a.device if a.device in ("cpu", "cuda", "auto") else "auto"
    try:
        model = WhisperModel(a.model, device=dev, compute_type=a.compute)
    except Exception as e:  # noqa: BLE001
        print("加载本地 faster-whisper 模型失败: %s" % e, file=sys.stderr)
        return 4
    lang = (a.language or "zh").strip() or None
    try:
        seg_iter, info = model.transcribe(a.input, language=lang, word_timestamps=True, vad_filter=False)
        out = {"engine": "faster-whisper", "language": getattr(info, "language", lang) or lang or "zh", "duration": float(getattr(info, "duration", 0) or 0), "model": a.model, "deviceUsed": dev, "segments": []}
        for seg in seg_iter:
            words = []
            for w in (getattr(seg, "words", None) or []):
                text = getattr(w, "word", "")
                if not str(text).strip():
                    continue
                prob = getattr(w, "probability", None)
                words.append({"word": str(text), "start": float(getattr(w, "start", 0.0)), "end": float(getattr(w, "end", getattr(w, "start", 0.0))), **({"probability": float(prob)} if prob is not None else {})})
            out["segments"].append({"start": float(seg.start), "end": float(seg.end), "text": str(getattr(seg, "text", "")), "words": words})
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False)
        print("[faster-whisper] %d 段，耗时完成" % len(out["segments"]), file=sys.stderr)
        return 0
    except Exception as e:  # noqa: BLE001
        print("faster-whisper 听写失败: %s" % e, file=sys.stderr)
        return 5


if __name__ == "__main__":
    sys.exit(main())
