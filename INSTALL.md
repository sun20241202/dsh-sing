# 小白装法（Windows）

> 按这四步走。装完说一句话就能唱。
> 流水线仓库里**自带**（`pipeline/sing_light.py`），不用自己找脚本。

## 0. 先确认你手上有这些

- Windows 10/11，一张 NVIDIA 显卡（显存 6GB 以上；没有显卡也能跑，会很慢）
- 装好了 DSH（DeepSeek Harness）
- 一副音色模型：`名字.pth` + `名字.index`（两个文件，名字要一样）
- 会下文件、会双击、按回车——够了

## 1. 装 Python 环境（一次）

1. 装 Python **3.10 或 3.11**：https://www.python.org/downloads/
   安装时勾上 **"Add Python to PATH"**。
2. 在本仓库目录里打开终端（地址栏输 `cmd` 回车也行），运行：

   ```
   powershell -ExecutionPolicy Bypass -File setup.ps1
   ```

   Linux / macOS 用 `bash setup.sh`。

   它会建 `.venv`，装 `rvc-python`、`demucs`、`imageio-ffmpeg`（会下 torch，慢，等它跑完）。

## 2. 装插件

- 把本仓库放进 DSH 的插件目录，或者从本地路径安装。
- **`cordis.patch.yml` 里什么都不用填**——插件会自己找：

  | 东西 | 默认位置 |
  |---|---|
  | Python | 仓库下的 `.venv` |
  | 流水线 | `pipeline/sing_light.py`（自带） |
  | 嗓子 | `voice-models/` |
  | 原曲 | `songs/` |
  | 输出 | `out/` |

  （东西放在别处，才需要填路径。）

## 3. 放嗓子进去

把音色的两个文件放进 `voice-models/`，名字要一样：`my_voice.pth` + `my_voice.index`。

> 流水线是仓库里自带的：demucs 分人声 → RVC 换声 → 混回伴奏 → 响度到 -14 LUFS。
> 你要是有更好的自己的脚本，丢成 `pipeline/sing_v2.py`（插件会优先用它）。

## 4. 重启 DSH，自检一下

在对话里说：

```
用 sing_check 看看环境
```

它会逐项打勾：python / 流水线 / 音色 / 原曲目录 / 输出目录 / 显卡。
有 ❌ 的，它会告诉你下一步做什么。全绿了就说：

```
用 sing_song 唱 xxx，音色 my_voice
```

第一次跑会下载模型（demucs 权重、RVC 的 hubert/rmvpe），会多等几分钟；之后有缓存。
之后一两分钟出 mp3，路径会告诉你。

**想改默认参数（不用改代码）**：说「用 sing_settings 看看现在什么参数」，
再说「把 indexRate 改成 0.5」这样就行；要全部回默认就说「用 sing_settings reset」。
改好的值存在仓库旁边的 `settings.json`。

---

## 常见问题

**「找不到 python」**
Python 没装或没勾 Add to PATH。重装一次，勾上那个选项。

**「音色目录里没有 .pth」**
还没把音色放进去。没有音色就不能唱——音色要自己训或找有授权的现成的。

**「音色缺同名 .index」**
只有 `.pth` 没有 `.index`。两个要成对放（`名字.pth` + `名字.index`）。

**「流水线脚本」❌**
确认仓库里 `pipeline/sing_light.py` 还在（装插件时别只拷 lib）。

**「显卡 / torch」❌**
没显卡：调用时传 `device: "cpu"`（很慢，能用）。
有显卡但报 CPU：torch 装成 CPU 版了，重装 CUDA 版。

**唱出来破音**
先查三个：`indexRate`（默认 0.55，别开高）、`filterRadius`（默认 9）、`protect`（0.5）。

**唱出来有原唱的声音混着**
demucs 分不干净。换你自己的 `sing_v2.py`（v2 两级分离会再拆一次伴唱）能好。
