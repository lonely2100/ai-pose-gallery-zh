// 统计图库条目数：node scripts/count-gallery.mjs <data目录>
import fs from 'node:fs'
import path from 'node:path'

const dir = process.argv[2]
const files = ['pose-zh.json', 'costume-zh.json', 'costume-anime-zh.json', 'costume-gia-anime-zh.json', 'costume-shisei-zh.json', 'portrait-zh.json']
const out = {}
for (const f of files) {
  const p = path.join(dir, f)
  if (!fs.existsSync(p)) { out[f] = null; continue }
  const j = JSON.parse(fs.readFileSync(p, 'utf8'))
  const arr = Array.isArray(j) ? j : j.items || j.list || []
  out[f] = arr.length
}
const sum = (o, keys) => keys.reduce((s, k) => s + (o[k] || 0), 0)
out.__poses = out['pose-zh.json'] || 0
out.__costumes = sum(out, ['costume-zh.json', 'costume-anime-zh.json', 'costume-gia-anime-zh.json', 'costume-shisei-zh.json'])
out.__portraits = out['portrait-zh.json'] || 0
out.__total = out.__poses + out.__costumes + out.__portraits
console.log(JSON.stringify(out, null, 2))
