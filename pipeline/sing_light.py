#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""dsh-sing 精简流水线（light）

demucs(htdemucs) 分离 → 整曲移调（可选）→ RVC 换声 → 简单混音 → mp3

只需要 pip 装的包：rvc-python、demucs、imageio-ffmpeg、soundfile、librosa、numpy
（setup.ps1 / setup.sh 会一起装好）

参数和 sing_v2.py 完全兼容（插件就是这么调的）：
  --song --out --model --index --transpose --chunk --overlap --protect
  --filter-radius --index-rate --harm-gain --device --workdir
注意：demucs 分不出伴唱轨，所以 --harm-gain / --with-harm / --harm-her 会被忽略。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path


def log(*a):
    print(*a, flush=True)


def get_ffmpeg() -> str:
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return shutil.which("ffmpeg") or "ffmpeg"


def run(cmd, **kw):
    p = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, errors="replace", **kw)
    if p.returncode != 0:
        raise SystemExit(
            f"{Path(str(cmd[0])).name} 失败：\n{(p.stderr or p.stdout or '')[-1500:]}"
        )
    return p


def duration(p: Path, ffmpeg: str) -> float:
    r = subprocess.run([ffmpeg, "-i", str(p)], capture_output=True, text=True, errors="replace")
    m = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", r.stderr or "")
    if not m:
        raise SystemExit(f"读不到时长：{p}")
    h, mi, s = m.groups()
    return int(h) * 3600 + int(mi) * 60 + float(s)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--song", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--index", default="")
    ap.add_argument("--no-index", action="store_true")
    ap.add_argument("--transpose", type=int, default=0)
    ap.add_argument("--chunk", type=float, default=300.0)
    ap.add_argument("--overlap", type=float, default=0.0)
    ap.add_argument("--protect", type=float, default=0.5)
    ap.add_argument("--index-rate", type=float, default=0.55)
    ap.add_argument("--filter-radius", type=int, default=9)
    ap.add_argument("--harm-gain", type=float, default=0.0)
    ap.add_argument("--with-harm", action="store_true")
    ap.add_argument("--harm-her", action="store_true")
    ap.add_argument("--vocal-eq", action="store_true")
    ap.add_argument("--device", default="cuda:0")
    ap.add_argument("--workdir", default="")
    ap.add_argument("--refresh-stems", action="store_true")
    args = ap.parse_args()

    t0 = time.time()
    song = Path(args.song)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    work = Path(args.workdir) if args.workdir else out.parent / ("sing_work_" + song.stem)
    work.mkdir(parents=True, exist_ok=True)
    ffmpeg = get_ffmpeg()
    device = (args.device or "cuda:0").strip()

    if not song.exists():
        raise SystemExit(f"原曲不存在：{song}")
    if not Path(args.model).exists():
        raise SystemExit(f"音色模型不存在：{args.model}")

    # ── 0. 统一成 44.1k 双声道 wav ────────────────────────────────────────
    wav = work / "song.wav"
    run([ffmpeg, "-y", "-i", str(song), "-ar", "44100", "-ac", "2", str(wav)])

    # ── 1. demucs 分离 ────────────────────────────────────────────────────
    log("[1/3] demucs 分离人声…")
    import numpy as np
    import soundfile as sf
    import torch
    from demucs.api import Separator

    sep = Separator(model="htdemucs", device=device)
    origin, stems = sep.separate_audio_file(wav)
    sr = sep.samplerate
    vocals = stems["vocals"]
    inst = origin - vocals  # 其余三轨（鼓/贝斯/其它）加起来 = 伴奏

    voc_path = work / "vocals.wav"
    inst_path = work / "inst.wav"
    sf.write(str(voc_path), np.asarray(vocals).T.astype("float32"), sr)
    sf.write(str(inst_path), np.asarray(inst).T.astype("float32"), sr)

    peak = float(np.max(np.abs(np.asarray(vocals)))) if vocals.numel() else 0.0
    if peak < 1e-4:
        raise SystemExit(
            "❌ 人声轨是静的：这首音频里没有人声（可能是纯伴奏、或者 demucs 没分出来）。"
        )
    log(f"[1/3] 分离好了：人声峰值 {peak:.3f}")

    # 释放 demucs 占的显存
    del sep, origin, stems, vocals, inst
    try:
        torch.cuda.empty_cache()
    except Exception:
        pass
    import gc

    gc.collect()

    # ── 2. 整曲移调（三轨一起移；RVC 的 f0up_key 保持 0）────────────────
    if args.transpose:
        ratio = 2 ** (args.transpose / 12)
        log(f"[移调] 整曲 {args.transpose:+d} 半音")
        for p in (voc_path, inst_path):
            q = p.with_name(p.stem + "_t.wav")
            run([ffmpeg, "-y", "-i", str(p), "-af", f"rubberband=pitch={ratio:.6f}",
                 "-ar", "44100", str(q)])
            q.replace(p)

    # ── 3. RVC 换声 ──────────────────────────────────────────────────────
    log("[2/3] RVC 换声…")
    from rvc_python.infer import RVCInference

    model = Path(args.model)
    model_dir = str(model.parent)
    use_index = (not args.no_index) and bool(args.index) and Path(args.index).exists()
    rvc = RVCInference(models_dir=model_dir, device=device)
    if use_index:
        rvc.load_model(str(model), index_path=str(args.index))
    elif args.index and not args.no_index:
        log(f"[RVC] 找不到索引文件，按无索引跑：{args.index}")
        rvc.load_model(str(model))
    else:
        rvc.load_model(str(model))

    rvc.set_params(
        f0method="rmvpe",
        index_rate=args.index_rate if use_index else 0.0,
        protect=args.protect,
        rms_mix_rate=0.25,
        f0up_key=0,
        filter_radius=args.filter_radius,
    )

    log(f"[RVC] 模型 {model.name} / index={'有' if use_index else '无'} / "
        f"index_rate={args.index_rate} protect={args.protect} filter_radius={args.filter_radius}")
    res = rvc.vc.vc_single(
        sid=0,
        input_audio_path=str(voc_path),
        f0_up_key=0,
        f0_method="rmvpe",
        file_index=str(args.index) if use_index else "",
        index_rate=args.index_rate if use_index else 0.0,
        filter_radius=args.filter_radius,
        resample_sr=0,
        rms_mix_rate=0.25,
        protect=args.protect,
        f0_file="",
        file_index2="",
    )
    audio, sr_out = res if isinstance(res, tuple) else (res, rvc.vc.tgt_sr)
    conv = work / "vocals_her.wav"
    sf.write(str(conv), audio, sr_out)
    log(f"[2/3] 换声好了：{conv.name}")

    # 采样率对齐
    conv44 = work / "vocals_her_44k.wav"
    run([ffmpeg, "-y", "-i", str(conv), "-ar", "44100", "-ac", "2", str(conv44)])

    # ── 4. 混音 + 响度 ────────────────────────────────────────────────────
    log("[3/3] 混音…")
    mix = work / "mix.wav"
    fc = (
        "[0:a][1:a]amix=inputs=2:duration=first:normalize=0,"
        "alimiter=limit=0.97,loudnorm=I=-14:TP=-1.0:LRA=11[out]"
    )
    run([ffmpeg, "-y", "-i", str(conv44), "-i", str(inst_path),
         "-filter_complex", fc, "-map", "[out]", "-ar", "44100", str(mix)])
    run([ffmpeg, "-y", "-i", str(mix), "-c:a", "libmp3lame", "-b:a", "192k", str(out)])

    if not out.exists() or out.stat().st_size < 2000:
        raise SystemExit("没产出 mp3")

    log(json.dumps({
        "ok": True,
        "output": str(out),
        "sizeBytes": out.stat().st_size,
        "elapsedMs": int((time.time() - t0) * 1000),
        "durationSec": round(duration(out, ffmpeg), 2),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
