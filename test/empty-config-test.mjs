import { apply } from '../lib/index.js'

const tools = []
apply({ inject: (deps, cb) => cb({ tools: { register: (t) => { tools.push(t) } } }) }, {})

console.log('registered:', tools.map((t) => t.name).join(', '))
const check = tools.find((t) => t.name === 'sing_check')
if (check) {
  const r = await check.execute({})
  console.log('--- sing_check (empty config) ---')
  console.log(r.message)
}
const voices = tools.find((t) => t.name === 'sing_voices')
if (voices) console.log('--- sing_voices ---\n' + JSON.stringify(await voices.execute({})).slice(0, 300))
const song = tools.find((t) => t.name === 'sing_song')
if (song) console.log('--- sing_song (empty config) ---\n' + JSON.stringify(await song.execute({ song: 'x' })).slice(0, 500))
