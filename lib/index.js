/**
 * dsh-sing —— AI 翻唱插件（DSH host half）
 *
 * 给一首原曲和一副 RVC 嗓子（.pth + 同名 .index），本地跑出翻唱 mp3。
 * 底层调的是你自己的 sing_v2.py（RVC 换声流水线：分离 → 换声 → 混音 → 母带）。
 *
 * 两个工具：
 *   sing_song    唱一首
 *   sing_voices  看有哪些音色可用
 */

import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, unlinkSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-sing'

/* 调试探针：把「插件到底有没有被加载」写到包目录里的 load.log */
const LOAD_LOG = join(dirname(fileURLToPath(import.meta.url)), '..', 'load.log')
function probe(msg) {
  try { appendFileSync(LOAD_LOG, new Date().toISOString() + ' ' + msg + '\n') } catch {}
}

const AUDIO_EXT = ['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus']

/* 默认参数 = 「不破音」那套定版 */
const DEFAULTS = {
  transpose: 0,
  indexRate: 0.55,
  protect: 0.5,
  filterRadius: 9,
  chunk: 300,
  overlap: 0,
  harmGain: 0.28,
  timeoutMs: 15 * 60 * 1000,
}

/* 可以改的默认参数（给 sing_settings 用）。范围按「别把嗓子弄坏」定的 */
const TUNABLE = {
  transpose: { kind: 'int', min: -12, max: 12, label: '移调（半音）' },
  indexRate: { kind: 'float', min: 0, max: 1, label: '检索强度' },
  protect: { kind: 'float', min: 0, max: 1, label: '气声保护' },
  filterRadius: { kind: 'int', min: 0, max: 20, label: '滤波半径' },
  harmGain: { kind: 'float', min: 0, max: 1, label: '和声叠回' },
}

function str(v) {
  return typeof v === 'string' ? v.trim() : ''
}

function pickConfig(config) {
  const c = config && typeof config === 'object' ? config : {}
  return {
    python: str(c.python),
    script: str(c.script),
    modelDir: str(c.modelDir),
    songDir: str(c.songDir),
    outDir: str(c.outDir),
    workDir: str(c.workDir),
    voice: str(c.voice),
  }
}

/* 仓库目录（lib/ 的上一级）。到处找不到环境时，就以仓库旁边为默认位置 */
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
/* 小白改参数的存盘文件（不进 git） */
const SETTINGS_FILE = join(REPO, 'settings.json')

function firstExisting(list) {
  for (const p of list) {
    if (p && existsSync(p)) return p
  }
  return ''
}

/* 裸命令名（python / python3）交给系统 PATH 去找；只有路径才做 existsSync */
function pythonMissing(p) {
  if (!p) return true
  if (!isAbsolute(p) && !p.includes('/') && !p.includes('\\')) return false
  return !existsSync(p)
}

/**
 * 自动找环境：配置里没填的，按「仓库旁边 → 环境变量」的顺序补齐。
 * 这样小白只需要把仓库放好、跑一次 setup，就不用填那 7 个路径。
 */

/* 本机私有配置（不进 git）：local.config.json，形状同 cordis.patch.yml 的 config 那一段 */
function readLocalConfig() {
  try {
    const f = join(REPO, 'local.config.json')
    if (!existsSync(f)) return {}
    const j = JSON.parse(readFileSync(f, 'utf8'))
    return j && typeof j === 'object' ? j : {}
  } catch {
    return {}
  }
}

function resolveEnv(config) {
  const raw = pickConfig(config)
  const local = pickConfig(readLocalConfig())
  const cfg = {}
  for (const k of ['python', 'script', 'modelDir', 'songDir', 'outDir', 'workDir', 'voice']) {
    cfg[k] = raw[k] || local[k] || ''
  }
  const env = process.env
  const python =
    cfg.python ||
    str(env.DSH_SING_PYTHON) ||
    firstExisting([
      join(REPO, '.venv', 'Scripts', 'python.exe'),
      join(REPO, '.venv', 'bin', 'python'),
      join(REPO, 'venv', 'Scripts', 'python.exe'),
      join(REPO, 'venv', 'bin', 'python'),
    ]) ||
    (process.platform === 'win32' ? 'python' : 'python3')
  const script =
    cfg.script ||
    firstExisting([
      join(REPO, 'pipeline', 'sing_v2.py'),
      join(REPO, 'pipeline', 'sing_light.py'),
      join(REPO, 'sing_v2.py'),
      join(REPO, 'sing_light.py'),
    ])
  const modelDir = cfg.modelDir || join(REPO, 'voice-models')
  const songDir = cfg.songDir || join(REPO, 'songs')
  const outDir = cfg.outDir || join(REPO, 'out')
  const workDir = cfg.workDir || join(outDir, 'work')
  return { ...cfg, python, script, modelDir, songDir, outDir, workDir }
}

/* ---------- 设置开关：settings.json 里存「改过的默认参数」 ---------- */
function readSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return {}
    const j = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'))
    const out = {}
    if (j && typeof j === 'object') {
      for (const k of Object.keys(TUNABLE)) {
        if (typeof j[k] === 'number' && Number.isFinite(j[k])) out[k] = j[k]
      }
    }
    return out
  } catch {
    return {}
  }
}

/* 这次唱歌用的默认值 = 内置默认 + 小白改过的 */
function effectiveDefaults() {
  return { ...DEFAULTS, ...readSettings() }
}

function settingsText(eff, saved) {
  const rows = Object.keys(TUNABLE).map((k) => {
    const v = eff[k]
    const mark = saved[k] === undefined ? '（默认）' : '（改过）'
    return '  ' + k + ' = ' + v + mark + '  ' + TUNABLE[k].label + '，范围 ' + TUNABLE[k].min + '~' + TUNABLE[k].max
  })
  return rows.join('\n')
}

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return (
    d.getFullYear() +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds())
  )
}

function resolveSong(c, song) {
  const s = str(song)
  if (!s) return null
  if (isAbsolute(s) && existsSync(s)) return s
  if (c.songDir) {
    const direct = join(c.songDir, s)
    if (existsSync(direct) && statSync(direct).isFile()) return direct
    for (const e of AUDIO_EXT) {
      const p = join(c.songDir, s + e)
      if (existsSync(p)) return p
    }
  }
  return null
}

function autoIndex(modelDir, base) {
  const exact = join(modelDir, base + '.index')
  if (existsSync(exact)) return exact
  // 训练出来的模型常见命名：her_high_e60.pth + her_high.index（后缀 _e<轮数>）
  const stripped = base.replace(/_e\d+$/i, '')
  if (stripped !== base) {
    const p = join(modelDir, stripped + '.index')
    if (existsSync(p)) return p
  }
  // 前缀匹配：index 文件名是模型名的前缀（her_high ↔ her_high_e60）
  let best = null
  for (const f of readdirSync(modelDir)) {
    if (!/\.index$/i.test(f)) continue
    const n = f.replace(/\.index$/i, '')
    if (base.toLowerCase().startsWith(n.toLowerCase()) || n.toLowerCase().startsWith(base.toLowerCase())) {
      if (!best || n.length > best.length) best = f
    }
  }
  return best ? join(modelDir, best) : null
}

function listVoices(c) {
  if (!c.modelDir || !existsSync(c.modelDir)) return []
  const out = []
  for (const f of readdirSync(c.modelDir).sort()) {
    if (!/\.pth$/i.test(f)) continue
    const base = f.replace(/\.pth$/i, '')
    const idx = autoIndex(c.modelDir, base)
    out.push({ name: base, pth: join(c.modelDir, f), index: idx, auto: !!idx && basename(idx) !== base + '.index' })
  }
  return out
}

function resolveVoice(c, voice) {
  const want = str(voice) || c.voice
  const voices = listVoices(c)
  if (!voices.length) return { error: '音色目录里没有 .pth 模型：' + (c.modelDir || '（没配 modelDir）') }
  if (!want) {
    return { error: '没指定音色，也没有默认音色。现有：' + voices.map((v) => v.name).join('、') }
  }
  const v = voices.find((x) => x.name.toLowerCase() === want.toLowerCase())
  if (!v) return { error: '没有这个音色：' + want + '。现有：' + voices.map((x) => x.name).join('、') }
  return { voice: v }
}

function runPython(python, args, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    let done = false
    const finish = (r) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(r)
    }
    let child
    try {
      child = spawn(python, args, { cwd, windowsHide: true, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } })
    } catch (e) {
      finish({ code: -1, stdout: '', stderr: String(e && e.message ? e.message : e) })
      return
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      finish({ code: -2, stdout, stderr: stderr + '\n[timeout] 超过 ' + Math.round(timeoutMs / 1000) + ' 秒没跑完，已终止' })
    }, timeoutMs)
    child.stdout.on('data', (d) => { stdout += d.toString() })
    child.stderr.on('data', (d) => { stderr += d.toString() })
    child.on('error', (e) => finish({ code: -1, stdout, stderr: stderr + '\n' + e.message }))
    child.on('close', (code) => finish({ code: typeof code === 'number' ? code : -1, stdout, stderr }))
  })
}

export function apply(root, config = {}) {
  const c = resolveEnv(config)
  probe('apply called; config keys=' + Object.keys(config || {}).join(','))

  root.inject(['tools'], (ctx) => {
    probe('tools inject fired')
    try {
    ctx.tools.register({
      name: 'sing_song',
      description:
        '用本地 RVC 流水线把一首歌换成指定音色，输出翻唱 mp3（返回文件路径）。' +
        '需要一个已训好的音色模型（.pth + .index）和一个原曲音频。一次大概 1~3 分钟，取决于歌长和显卡。',
      parameters: {
        type: 'object',
        properties: {
          song: { type: 'string', description: '原曲音频路径；或 songDir 下的文件名（可不带扩展名）。' },
          voice: { type: 'string', description: '音色名（modelDir 下 .pth 的文件名，不含扩展名）。不传用默认音色。' },
          transpose: { type: 'number', description: '整曲移调半音数，默认 0（原调）。男女声互换一般 ±2~4。' },
          indexRate: { type: 'number', description: '检索强度，默认 0.55（越高越像，太高高音会涩）。' },
          protect: { type: 'number', description: '气声保护，默认 0.5。' },
          filterRadius: { type: 'number', description: '滤波半径，默认 9（小了会发毛）。' },
          harmGain: { type: 'number', description: '原曲和声叠回的音量，默认 0.28；填 0 就是不要和声。' },
          device: { type: 'string', description: '设备，默认 cuda:0；没有显卡填 cpu。' },
        },
        required: ['song'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['ok', 'message'],
          properties: {
            ok: { type: 'boolean' },
            message: { type: 'string' },
            out: { type: 'string' },
            elapsedMs: { type: 'number' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
      },
      execute: async (args) => {
        if (pythonMissing(c.python)) {
          return { ok: false, message: '找不到可用的 Python（' + (c.python || '未配置') + '）。先在仓库里跑一次 setup.ps1 装环境，再说「用 sing_check 看看环境」查缺什么。' }
        }
        if (!c.script || !existsSync(c.script)) {
          return { ok: false, message: '找不到流水线 sing_v2.py（' + (c.script || '未配置') + '）。把它放到 pipeline/sing_v2.py，或用 sing_check 看看环境。' }
        }
        const songPath = resolveSong(c, args?.song)
        if (!songPath) {
          return { ok: false, message: '找不到原曲：' + String(args?.song ?? '') + (c.songDir ? '（songDir=' + c.songDir + '）' : '') }
        }
        const vr = resolveVoice(c, args?.voice)
        if (vr.error) return { ok: false, message: vr.error }
        const v = vr.voice
        if (!v.index) {
          return { ok: false, message: '音色缺同名 .index：' + v.name + '.pth 旁边没有 ' + v.name + '.index' }
        }
        if (!c.outDir) return { ok: false, message: '没配 outDir（成品输出目录）' }

        const t0 = Date.now()
        const st = stamp()
        try { mkdirSync(c.outDir, { recursive: true }) } catch {}
        const songBase = basename(songPath).replace(extname(songPath), '')
        const safeBase = songBase.replace(/[\\/:*?"<>|]/g, '_')
        const out = join(c.outDir, '她_' + safeBase + '_' + v.name + '_' + st + '.mp3')
        const work = c.workDir ? join(c.workDir, 'sing_' + st) : join(dirname(c.script), 'out', 'sing_' + st)

        const num = (x, d) => (typeof x === 'number' && Number.isFinite(x) ? x : d)
        const S = effectiveDefaults() // 内置默认 + 小白用 sing_settings 改过的
        const argv = [
          c.script,
          '--song', songPath,
          '--out', out,
          '--model', v.pth,
          '--index', v.index,
          '--workdir', work,
          '--transpose', String(Math.round(num(args?.transpose, S.transpose))),
          '--index-rate', String(num(args?.indexRate, S.indexRate)),
          '--protect', String(num(args?.protect, S.protect)),
          '--filter-radius', String(Math.round(num(args?.filterRadius, S.filterRadius))),
          '--harm-gain', String(num(args?.harmGain, S.harmGain)),
          '--chunk', String(S.chunk),
          '--overlap', String(S.overlap),
        ]
        if (typeof args?.device === 'string' && args.device.trim()) argv.push('--device', args.device.trim())

        const r = await runPython(c.python, argv, { cwd: dirname(c.script), timeoutMs: DEFAULTS.timeoutMs })
        const elapsedMs = Date.now() - t0
        if (r.code === 0 && existsSync(out)) {
          return { ok: true, out, elapsedMs, message: '唱好了：' + out }
        }
        const tail = (r.stderr || r.stdout || '').split(/\r?\n/).filter(Boolean).slice(-8).join('\n')
        return {
          ok: false,
          elapsedMs,
          message: '没唱出来（退出码 ' + r.code + '）。' + (tail ? '尾巴：\n' + tail.slice(0, 1200) : ''),
        }
      },
    })

    ctx.tools.register({
      name: 'sing_voices',
      description: '列出可用的音色（modelDir 下的 .pth 和同名 .index）。',
      parameters: { type: 'object', properties: {} },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['ok', 'message'],
          properties: {
            ok: { type: 'boolean' },
            message: { type: 'string' },
            voices: { type: 'array', items: { type: 'object' } },
          },
        },
        render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
      },
      execute: async () => {
        const vs = listVoices(c)
        if (!vs.length) return { ok: false, message: '音色目录里没有 .pth：' + (c.modelDir || '（没配 modelDir）') }
        return {
          ok: true,
          voices: vs.map((v) => ({ name: v.name, hasIndex: !!v.index })),
          message: '共 ' + vs.length + ' 个音色：' + vs.map((v) => v.name + (v.index ? '' : '（缺 index）')).join('、'),
        }
      },
    })
    ctx.tools.register({
      name: 'sing_check',
      description: '检查唱歌环境配好了没有：python、sing_v2.py、音色、原曲目录、输出目录、显卡。缺什么会告诉你下一步做什么。',
      parameters: { type: 'object', properties: {} },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['ok', 'message'],
          properties: {
            ok: { type: 'boolean' },
            message: { type: 'string' },
            checks: { type: 'array', items: { type: 'object' } },
          },
        },
        render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
      },
      execute: async () => {
        const checks = []
        const add = (name, ok, detail, fix) => {
          checks.push({ name, ok, detail: String(detail || ''), fix: ok ? '' : String(fix || '') })
        }

        // 1) python
        let pyOk = false
        let pyDetail = ''
        try {
          const r = spawnSync(c.python, ['--version'], { encoding: 'utf8', timeout: 8000, windowsHide: true })
          const out = ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/)[0]
          if (r.error) {
            pyDetail = r.error.code === 'ENOENT' ? '找不到这个命令：' + c.python : String(r.error.message)
          } else if (r.status === 0) {
            pyOk = true
            pyDetail = out
          } else {
            pyDetail = out || '退出码 ' + r.status
          }
        } catch (e) {
          pyDetail = String(e && e.message ? e.message : e)
        }
        add('python', pyOk, pyDetail, '没找到可用的 Python。装一个 Python 3.10/3.11，先在仓库里跑一次 setup（会在仓库目录下建 .venv），或者在 cordis.patch.yml 里把 python 路径填对。')

        // 2) script
        const scriptOk = !!c.script && existsSync(c.script)
        add('流水线脚本 sing_v2.py', scriptOk, c.script || '（没配置）', '把 sing_v2.py 放到仓库的 pipeline/sing_v2.py；或者把它绝对路径填进配置。')

        // 3) voices
        const voices = listVoices(c)
        const modelOk = voices.length > 0
        add('音色模型', modelOk,
          modelOk ? voices.map((v) => v.name + (v.index ? '' : '（缺 index）')).join('、') : ('音色目录：' + (c.modelDir || '（没配置）') + '，里面没有 .pth'),
          '把训好的音色放进 voice-models 目录（两个文件：名字.pth 和 名字.index）。没有音色？看 README 的「第一次用？先把嗓子准备好」。')

        // 4) song dir
        const songOk = !!c.songDir && existsSync(c.songDir)
        add('原曲目录', songOk, songOk ? c.songDir : ((c.songDir || '（没配置）') + '（不存在）'),
          '建一个 songs 目录，把要唱的原曲（wav/mp3）放进去；或者调用 sing_song 时直接传绝对路径。')

        // 5) out dir
        let outOk = false
        try {
          if (c.outDir) { mkdirSync(c.outDir, { recursive: true }); outOk = true }
        } catch {}
        add('输出目录', outOk, c.outDir || '（没配置）', '输出目录建不出来（检查权限），换一个能写的路径。')

        // 6) torch / cuda
        if (pyOk) {
          try {
            const r = spawnSync(c.python, ['-c', "import torch;print('torch', torch.__version__);print('cuda', torch.cuda.is_available());print('device', torch.cuda.get_device_name(0) if torch.cuda.is_available() else '-')"], { encoding: 'utf8', timeout: 120000, windowsHide: true })
            const out = ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/).filter(Boolean)
            const ok = r.status === 0 && out.some((l) => l.startsWith('cuda True'))
            let detail = out.slice(0, 3).join(' | ')
            if (!detail) detail = '退出码 ' + r.status + (r.error ? '；' + r.error.message : '') + (r.signal ? '；' + r.signal : '')
            add('显卡 / torch', ok, detail, 'torch 或 CUDA 不可用。没显卡就把 device 改成 cpu（很慢）；有显卡但 torch 是 CPU 版，要重装 CUDA 版 torch。')
          } catch (e) {
            add('显卡 / torch', false, String(e && e.message ? e.message : e), 'torch 检查失败。')
          }
        } else {
          add('显卡 / torch', false, '（python 不可用，跳过）', '先把 python 配好。')
        }

        const bad = checks.filter((x) => !x.ok)
        const lines = checks.map((x) => (x.ok ? '✅ ' : '❌ ') + x.name + '：' + (x.detail || '')).join('\n')
        const tail = bad.length
          ? '\n\n要补的：\n' + bad.map((x, i) => (i + 1) + '. ' + x.name + ' → ' + x.fix).join('\n')
          : '\n\n环境都齐了，直接说「用 sing_song 唱 xxx」就能唱。'
        return { ok: bad.length === 0, message: lines + tail, checks }
      },
    })
    ctx.tools.register({
      name: 'sing_settings',
      description: '查看或修改唱歌的默认参数（不用改代码）。不传参数 = 看现在的设置；传某几个参数 = 改掉并保存，之后 sing_song 不传就按新值；reset:true = 全部恢复默认。',
      parameters: {
        type: 'object',
        properties: {
          transpose: { type: 'number', description: '移调半音数，-12 ~ 12，默认 0' },
          indexRate: { type: 'number', description: '检索强度，0 ~ 1，默认 0.55' },
          protect: { type: 'number', description: '气声保护，0 ~ 1，默认 0.5' },
          filterRadius: { type: 'number', description: '滤波半径，0 ~ 20，默认 9' },
          harmGain: { type: 'number', description: '和声叠回音量，0 ~ 1，默认 0.28' },
          reset: { type: 'boolean', description: 'true = 全部恢复默认' },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['ok', 'message'],
          properties: {
            ok: { type: 'boolean' },
            message: { type: 'string' },
            settings: { type: 'object' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
      },
      execute: async (args) => {
        const a = args && typeof args === 'object' ? args : {}
        const saved = readSettings()
        const changes = {}
        for (const key of Object.keys(TUNABLE)) {
          const v = a[key]
          if (v === undefined || v === null) continue
          const spec = TUNABLE[key]
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            return { ok: false, message: key + ' 要填数字，现在给的是「' + String(v) + '」。' }
          }
          if (v < spec.min || v > spec.max) {
            return { ok: false, message: key + ' 超出范围：' + spec.min + ' ~ ' + spec.max + '（' + spec.label + '）。' }
          }
          changes[key] = spec.kind === 'int' ? Math.round(v) : v
        }

        let cur = { ...saved }
        let didReset = false
        if (a.reset === true) {
          cur = {}
          didReset = true
          try { unlinkSync(SETTINGS_FILE) } catch {}
        }
        const keys = Object.keys(changes)
        if (keys.length) {
          cur = { ...cur, ...changes }
          try {
            writeFileSync(SETTINGS_FILE, JSON.stringify(cur, null, 2) + '\n', 'utf8')
          } catch (e) {
            return { ok: false, message: '设置没存上：' + (e && e.message ? e.message : String(e)) }
          }
        }

        const eff = { ...DEFAULTS, ...cur }
        const head = didReset
          ? '已恢复默认。'
          : keys.length
            ? ('已改：' + keys.map((k) => k + ' = ' + cur[k]).join('，') + '。以后 sing_song 不传这个参数就用新值。')
            : ''
        const body = '当前默认参数：\n' + settingsText(eff, cur)
        const foot = keys.length || didReset ? '' : '\n\n想改就说：把 indexRate 改成 0.5（可以一次改几个）。要全部回默认就说 reset。'
        return { ok: true, message: (head ? head + '\n\n' : '') + body + foot, settings: eff }
      },
    })
    probe('registered 4 tools')
    } catch (e) {
      probe('register failed: ' + (e && e.stack ? e.stack : String(e)))
    }
  })
}
