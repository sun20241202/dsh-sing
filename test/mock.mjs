// 本地冒烟测试：不经过 DSH，直接看插件注册出了哪些工具、环境找没找到
// 运行：node test/mock.mjs
// 要试唱：node test/mock.mjs --sing <原曲.wav> my_voice
import { apply } from '../lib/index.js'

const tools = []
const fakeCtx = { tools: { register: (t) => { tools.push(t) } } }
const fakeRoot = { inject: (deps, fn) => { if (deps.includes('tools')) fn(fakeCtx) } }

// 不传配置：走插件的自动找环境（仓库旁边的 .venv / pipeline / voice-models / songs / out）
apply(fakeRoot, {})

console.log('tools:', tools.map((t) => t.name).join(', '))

const check = tools.find((t) => t.name === 'sing_check')
if (check) {
  const r = await check.execute({})
  console.log(r.message)
}

const sing = tools.find((t) => t.name === 'sing_song')
if (sing && process.argv[2] === '--sing') {
  const r = await sing.execute({ song: process.argv[3], voice: process.argv[4] || '' })
  console.log(JSON.stringify(r, null, 1))
}
