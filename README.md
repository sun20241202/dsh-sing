# dsh-sing

GitHub: https://github.com/sun20241202/dsh-sing

给 DSH（DeepSeek Harness）用的一个插件：**让 AI 唱一首歌**。

丢给它一首原曲 + 一副已经训好的 RVC 音色（`.pth` + `.index`），
它在本地跑完整条翻唱流水线：**人声分离 → 换声 → 混回伴奏 / 和声 → 母带**，输出一个 mp3。

- 四个工具：`sing_song`（唱一首）、`sing_voices`（看有哪些音色）、`sing_check`（环境自检，缺什么告诉你怎么办）、`sing_settings`（改默认参数，不用改代码）
- 不联网、不上传。全部在你自己的机器上跑
- 自带一条精简流水线 `pipeline/sing_light.py`（demucs 分离 → RVC 换声 → 混音），不打包任何模型；
  你手上有更好的 `sing_v2.py` 就放进 `pipeline/`，会优先用它

> ⚠️ **本仓库不含任何音色模型。** `.pth` / `.index` 是训练出来的、带版权的产物，请自己准备，
> 并且只使用你有权使用的声音。想克隆谁的声音，先去拿到本人的授权。

## 小白速装（三分钟）

> 完整版看 [INSTALL.md](INSTALL.md)。

1. 装 Python 3.10/3.11（勾 Add to PATH），在这个仓库目录里跑 `powershell -ExecutionPolicy Bypass -File setup.ps1`
2. 把音色（`名字.pth` + `名字.index`）放进 `voice-models/`，原曲放进 `songs/`（流水线自带，不用放）
3. 重启 DSH，说一句：**用 sing_check 看看环境** —— 全绿就 **用 sing_song 唱 xxx**

**路径不用填。** 配置里留空时，插件自动找仓库旁边的：`.venv` → python、`pipeline/sing_light.py`（或 `sing_v2.py`）→ 流水线、
`voice-models/` → 嗓子、`songs/` → 原曲、`out/` → 输出。想放别处再改 `cordis.patch.yml`。

---

## 第一次用？先把嗓子准备好

插件本身**不带任何音色**。没模型会直接报错，而且会说清楚差在哪：

| 报错 | 意思 |
|---|---|
| `没配 python` / `没配 script` | `cordis.patch.yml` 里的路径还没填 |
| `音色目录里没有 .pth 模型` | `modelDir` 没配，或目录里没有嗓子 |
| `音色缺同名 .index` | 模型旁边少了配套的 `.index` |
| `没有这个音色：xxx。现有：a、b` | `voice` 写错了，用列出来的名字 |

**怎么搞到一副嗓子（两条路）：**

1. **自己训**（推荐，干净、可控）
   - 素材：10~20 分钟的**干声**——清唱或说话，无伴奏、无混响、无背景音，切成 3~10 秒小段。
   - 工具：RVC 训练脚本，跑 60 轮左右。
   - 产出：`<名字>.pth` + `<名字>.index`，两个一起放进 `modelDir`。
   - 素材脏，训出来的嗓子一定脏——这一步省不了。
2. **用公开的现成模型**
   - 网上（如 HuggingFace）有人训好的 RVC 模型；用之前确认**你有权使用**那个声音（名人、主播、他人的虚拟形象都要授权）。

把 `.pth` 和 `.index` 丢进 `modelDir`，`voice` 填文件名（不带后缀），调 `sing_voices` 能列出来，就能唱了。

---

## 需要什么

| 东西 | 说明 |
|---|---|
| DSH（DeepSeek Harness） | 插件宿主 |
| 一个 RVC 翻唱流水线 | **仓库自带** `pipeline/sing_light.py`（demucs 分离 → RVC 换声 → 混音）。有更好的 `sing_v2.py` 也可以换 |
| 一个训练好的音色 | `.pth` + 同名 `.index`，放在一个目录里 |
| Python 环境 | 装好 rvc-python / torch 等，能跑 `sing_v2.py` |
| 显卡 | 8G 显存够用（我们在 4060 上跑的）。没有显卡也能 CPU 跑，很慢 |

---

## 安装

### 1. 装插件

把这个仓库的目录放进 DSH 的插件目录，或者用 DSH 的插件管理界面从本地路径安装：

```
<DSH profile>/plugins/dsh-sing/
├── dsh-plugin.json
├── package.json
├── cordis.patch.yml
└── lib/index.js
```

### 2. 填配置

**可以直接跳过这一步** —— 配置留空，插件会自动找仓库旁边的 `.venv`、`pipeline/sing_light.py`（或 `sing_v2.py`）、
`voice-models/`、`songs/`、`out/`。

想放别处再编辑 `cordis.patch.yml` 里 `sing` 那段：

```yaml
- insert:
    - id: sing
      name: 'dsh-sing'
      config:
        python: 'E:/rvcpack/venv310/Scripts/python.exe'
        script: 'E:/rvcpack/pack/sing_v2.py'
        modelDir: 'E:/rvcpack/pack/voice-models'
        songDir: 'E:/rvcpack/pack/songs'
        outDir: 'E:/rvcpack/out'
        workDir: 'E:/rvcpack/pack/out/v2work'
        voice: 'your_voice_name'
```

| 项 | 说明 |
|---|---|
| `python` | 装了 rvc 依赖的 python 解释器 |
| `script` | 你的 `sing_v2.py` 的绝对路径 |
| `modelDir` | 音色目录：`<名字>.pth` 与 `<名字>.index` 配对放这里 |
| `songDir` | 原曲目录（可选；传绝对路径时不用） |
| `outDir` | 成品输出目录 |
| `workDir` | 临时工作目录（可选） |
| `voice` | 默认音色名（不带扩展名） |

### 3. 关于 `sing_v2.py`

插件只是壳——真正的换声、混音是流水线脚本干的。**仓库自带** `pipeline/sing_light.py`
（demucs htdemucs 分离 → RVC 换声 → 混音 → loudnorm -14 LUFS），`setup` 装完依赖就能跑。

想用更好的分离（MSST 两级：主唱 / 伴唱拆开），可以把你自己的 `sing_v2.py` 放进 `pipeline/sing_v2.py`，
插件会优先用它。它要接受的参数（我们用的那版）：

```
--song  <原曲>          --out <成品.mp3>
--model <音色.pth>      --index <音色.index>
--transpose 0           # 移调半音；原调 0
--chunk 300 --overlap 0 # 整首一段（别切成 30 秒小段，接缝会爆音）
--filter-radius 9       # 滤波半径（默认 3 会发毛）
--protect 0.5           # 气声保护
--index-rate 0.55       # 检索强度
--harm-gain 0.28        # 原曲和声压低叠回
--workdir <临时目录>
--device cuda:0
```

如果你的脚本参数名不一样，改 `lib/index.js` 里那几行 `argv` 就行。

---

## 用法

在 DSH 里直接说：

```
用 sing_check 看看环境
用 sing_song 唱《歌名》，音色 my_voice
```

或者工具参数：

```json
{
  "song": "songs/歌名.wav",
  "voice": "my_voice",
  "transpose": 0
}
```

返回：

```json
{ "ok": true, "out": "E:/rvcpack/out/她_勇者 her_high_20261224....mp3", "message": "唱好了：..." }
```

`sing_voices` 用来看看有哪些音色可用（缺 index 的会标出来）；
`sing_check` 检查环境（python / 流水线 / 音色 / 目录 / 显卡），缺什么会告诉你下一步做什么。

## 改参数（不用改代码）

跟它说「**用 sing_settings 看看现在什么参数**」，它会把当前默认值列出来。
想改就说「**把 indexRate 改成 0.5**」——改完存在仓库旁边的 `settings.json`（不进 git），之后每次 `sing_song` 不传这个参数就按新值来。

| 参数 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `transpose` | 0 | -12 ~ 12 | 移调半音数 |
| `indexRate` | 0.55 | 0 ~ 1 | 检索强度（越高越像，太高咬字会歪） |
| `protect` | 0.5 | 0 ~ 1 | 气声保护 |
| `filterRadius` | 9 | 0 ~ 20 | 滤波半径 |
| `harmGain` | 0.28 | 0 ~ 1 | 原曲和声叠回音量（0 = 不要和声） |

想全部回默认：说「**用 sing_settings reset**」（或删掉 `settings.json`）。
某一首想临时用别的值，照旧在 `sing_song` 里传那个参数就行，只影响这一次。

---

## 出问题先查这几处（破音 / 怪声）

1. **index-rate 别开高**：0.55 左右，0.75 以上高音容易发涩、咬字歪；
2. **rms-mix-rate**：要 0.25 左右，0 会让副歌顶到削波；
3. **filter-radius**：9，默认 3 会发毛；
4. **protect**：0.5，低了辅音和气声保不住；
5. **移调**：原调就是 0，别乱动；
6. **分离档位**：干净比快重要——干声里带伴奏残渣，高音处会破；
7. **`--chunk 300 --overlap 0`**：整首一段，别切成小段；
8. **模型和 index 必须配套**：混搭必然不像；
9. **内存 / 显存不够**：换声前把占显存的东西（TTS、别的模型）停掉。

---

## 目录结构

```
dsh-sing/
├── package.json
├── dsh-plugin.json
├── cordis.patch.yml   ← 配置（路径）
├── lib/index.js       ← 三个工具的实现（含自动找环境）
├── pipeline/sing_light.py  ← 自带流水线（demucs + RVC）
├── pipeline/sing_v2.py ← 可选：你自己的流水线，放进来会优先用
├── voice-models/      ← 你自己放：.pth + .index
├── songs/             ← 原曲
├── out/               ← 成品的输出目录
├── setup.ps1 / setup.sh  ← 一键装 python 环境
├── INSTALL.md         ← 小白版安装指南
├── README.md
└── LICENSE
```

---

## License

MIT（代码部分）。音色模型、歌曲、图像不在本仓库范围内，版权归各自权利人所有。
