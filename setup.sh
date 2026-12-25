#!/usr/bin/env bash
# dsh-sing 一键装环境（Linux / macOS）
set -e
echo "=== dsh-sing setup ==="

PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo "[!] 没找到 Python。先装 Python 3.10 或 3.11。"
  exit 1
fi

if [ ! -d .venv ]; then
  echo "[1/3] 创建 .venv ..."
  "$PY" -m venv .venv
else
  echo "[1/3] .venv 已存在，跳过"
fi

VPY=".venv/bin/python"
echo "[2/3] 升级 pip ..."
"$VPY" -m pip install --upgrade pip

if command -v nvidia-smi >/dev/null 2>&1; then
  echo "[3/3] 检测到 NVIDIA 显卡，先装 CUDA 版 torch（会下 2~3GB，慢）..."
  "$VPY" -m pip install -U torch torchaudio --index-url https://download.pytorch.org/whl/cu124
else
  echo "[3/3] 没检测到 NVIDIA 显卡，会装 CPU 版 torch（能跑，很慢）。"
fi
echo "[3/3] 安装 rvc-python + demucs + imageio-ffmpeg ..."
"$VPY" -m pip install -U rvc-python demucs imageio-ffmpeg

echo ""
echo "环境好了。流水线仓库里自带（pipeline/sing_light.py），还差一样："
echo "  把音色模型（.pth + .index）放到 voice-models/"
echo "然后重启 DSH，说一句：用 sing_check 看看环境。"
