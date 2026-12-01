// 把 giá-anime（ギア · 动漫）CDN 图片镜像到本地 public/gia-mirror
// 用法: node scripts/mirror-gia-anime.mjs [--concurrency=8]
// 特性: 断点续传（已存在的文件跳过）、失败重试、生成 manifest.json 供前端本地优先加载
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const DATA = path.join(ROOT, 'data/costume-gia-anime-zh.json')
const OUT = path.join(ROOT, 'public/gia-mirror')
const CONC = Number((process.argv.find((a) => a.startsWith('--concurrency=')) || '--concurrency=8').split('=')[1])
const RETRY = 3
const TIMEOUT = 30000

// 可用 --specs=thumbs,img 只下前两档（原图 PNG 与预览图 WebP 同为 512x768，
// 实测像素差仅 0.4%，不下 PNG 可省 437 MB）
const SPEC_ORDER = ['thumbs', 'img', 'png']
const SPECS_ALL = [
  { key: '缩略图', dir: 'thumbs' },
  { key: '预览图', dir: 'img' },
  { key: '原图', dir: 'png' },
]
const specArg = (process.argv.find((a) => a.startsWith('--specs=')) || '').split('=')[1]
const wanted = specArg ? specArg.split(',').map((s) => s.trim()).filter(Boolean) : SPEC_ORDER
const SPECS = SPECS_ALL.filter((s) => wanted.includes(s.dir))
if (!SPECS.length) throw new Error('--specs 至少指定一个: ' + SPEC_ORDER.join(','))
// manifest 登记门槛：thumbs + img 到齐即可（png 可选）
const REQUIRED = SPECS.filter((s) => s.dir !== 'png')

const items = JSON.parse(fs.readFileSync(DATA, 'utf8'))
for (const s of SPECS) fs.mkdirSync(path.join(OUT, s.dir), { recursive: true })

const tasks = []
for (const it of items) {
  for (const spec of SPECS) {
    const url = it[spec.key]
    if (!url || !/^https?:\/\//.test(url)) continue
    const name = decodeURIComponent(url.split('/').pop())
    const file = path.join(OUT, spec.dir, name)
    tasks.push({ id: it.id, spec: spec.dir, url, file, name })
  }
}

const stat = { total: tasks.length, skip: 0, ok: 0, fail: 0, bytes: 0, ms: 0 }
const failed = []
const started = Date.now()

async function download(t) {
  try {
    const size = fs.statSync(t.file).size
    if (size > 0) { stat.skip++; stat.bytes += size; return }
  } catch {}
  let lastErr = ''
  for (let i = 0; i < RETRY; i++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), TIMEOUT)
    try {
      const r = await fetch(t.url, { signal: ac.signal })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const buf = Buffer.from(await r.arrayBuffer())
      if (!buf.length) throw new Error('empty body')
      const tmp = t.file + '.part'
      fs.writeFileSync(tmp, buf)
      fs.renameSync(tmp, t.file)
      stat.ok++
      stat.bytes += buf.length
      return
    } catch (e) {
      lastErr = String(e.message || e).slice(0, 80)
      await new Promise((r) => setTimeout(r, 600 * (i + 1)))
    } finally {
      clearTimeout(timer)
    }
  }
  stat.fail++
  failed.push({ id: t.id, url: t.url, err: lastErr })
}

let cursor = 0
let lastLog = Date.now()
async function worker() {
  while (cursor < tasks.length) {
    const t = tasks[cursor++]
    await download(t)
    if (Date.now() - lastLog > 5000) {
      lastLog = Date.now()
      const done = stat.skip + stat.ok + stat.fail
      const pct = ((done / stat.total) * 100).toFixed(1)
      const mb = (stat.bytes / 1024 / 1024).toFixed(0)
      console.log(`[${pct}%] ${done}/${stat.total}  ok=${stat.ok} skip=${stat.skip} fail=${stat.fail}  ${mb}MB  ${((Date.now() - started) / 1000).toFixed(0)}s`)
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker))
stat.ms = Date.now() - started

// manifest：thumbs + img（以及本次下载的其它规格）齐全才登记；缺 png 时前端回退用 img
const byId = new Map()
for (const it of items) {
  const entry = {}
  for (const spec of SPECS) {
    const url = it[spec.key]
    if (!url) continue
    const name = decodeURIComponent(url.split('/').pop())
    const file = path.join(OUT, spec.dir, name)
    try {
      if (fs.statSync(file).size > 0) entry[spec.dir] = `/gia-mirror/${spec.dir}/${name}`
    } catch {}
  }
  const complete = REQUIRED.every((spec) => entry[spec.dir])
  if (complete) byId.set(it.id, entry)
}
const manifest = {
  source: 'https://ai-costume-anime-gallery.pages.dev/',
  generatedAt: new Date().toISOString(),
  specs: SPECS.map((s) => s.dir),
  fullEntries: byId.size,
  totalEntries: items.length,
  items: Object.fromEntries(byId),
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest))
fs.writeFileSync(path.join(ROOT, 'scripts/gia-mirror-failed.json'), JSON.stringify(failed, null, 1))

console.log('\n=== 完成 ===')
console.log(`任务 ${stat.total}，新下载 ${stat.ok}，跳过 ${stat.skip}，失败 ${stat.fail}`)
console.log(`合计 ${(stat.bytes / 1024 / 1024).toFixed(1)} MB，耗时 ${(stat.ms / 1000).toFixed(0)}s`)
console.log(`manifest 完整条目 ${byId.size}/${items.length}`)
if (failed.length) console.log('失败清单见 scripts/gia-mirror-failed.json')
