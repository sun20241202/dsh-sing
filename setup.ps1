# dsh-sing 一键装环境（Windows PowerShell）
# 用法：在仓库目录里右键 → 用 PowerShell 运行；或  powershell -ExecutionPolicy Bypass -File setup.ps1
$ErrorActionPreference = 'Stop'
Write-Host '=== dsh-sing setup ==='

$py = $null
foreach ($cand in @('python', 'py')) {
  if (Get-Command $cand -ErrorAction SilentlyContinue) { $py = $cand; break }
}
if (-not $py) {
  Write-Host '[!] 没找到 Python。先装 Python 3.10 或 3.11：https://www.python.org/downloads/'
  Write-Host '    安装时记得勾选 "Add Python to PATH"。'
  exit 1
}

if (-not (Test-Path '.venv')) {
  Write-Host '[1/3] 创建 .venv ...'
  & $py -m venv .venv
} else {
  Write-Host '[1/3] .venv 已存在，跳过'
}

$vpy = if (Test-Path '.venv\Scripts\python.exe') { '.venv\Scripts\python.exe' } else { '.venv/bin/python' }

Write-Host '[2/3] 升级 pip ...'
& $vpy -m pip install --upgrade pip

if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  Write-Host '[3/3] 检测到 NVIDIA 显卡，先装 CUDA 版 torch（会下 2~3GB，慢）...'
  & $vpy -m pip install -U torch torchaudio --index-url https://download.pytorch.org/whl/cu124
} else {
  Write-Host '[3/3] 没检测到 NVIDIA 显卡，会装 CPU 版 torch（能跑，很慢）。'
}
Write-Host '[3/3] 安装 rvc-python + demucs + imageio-ffmpeg ...'
& $vpy -m pip install -U rvc-python demucs imageio-ffmpeg

Write-Host ''
Write-Host '环境好了。流水线仓库里自带（pipeline\sing_light.py），还差一样：'
Write-Host '  把音色模型（.pth + .index）放到 voice-models\'
Write-Host '然后重启 DSH，说一句：用 sing_check 看看环境。'
