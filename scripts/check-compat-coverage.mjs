import fs from 'node:fs'
import path from 'node:path'
const dir = 'dist/assets'
const f = fs
  .readdirSync(dir)
  .filter((x) => x.endsWith('.css'))
  .map((x) => ({ x, m: fs.statSync(path.join(dir, x)).mtimeMs }))
  .sort((a, b) => b.m - a.m)[0].x
const t = fs.readFileSync(path.join(dir, f), 'utf8')

// 找出所有带 color-mix 兜底的规则（形如 .cls{prop:var(--x)}@supports (color:color-mix(...))
const re = /\.([a-zA-Z0-9_\\\/\-\[\].#:%>~+=(),*'"]+)\{[^{}]*\}@supports \(color:\s*color-mix/g
const uncovered = new Set()
let m
while ((m = re.exec(t))) uncovered.add(m[1])

// 对每个选择器，检查它的“最后一段类名”（去掉变体前缀/伪类）是否有 rgba/hex8 兜底规则
const missing = []
for (const sel of uncovered) {
  // 取出选择器里形如 hover\:bg-primary\/10 的整串
  const classes = sel.match(/[a-zA-Z0-9_\\\/\-\[\]().#:%>~+=,*'"\u4e00-\u9fa5]+/g) || []
  const tail = classes[classes.length - 1] || ''
  const hasCompat = t.includes(`.${tail}{`) || t.includes(`.${tail}:hover{`) ||
    t.includes(`.${tail}:focus{`) || t.includes(`.${tail}:focus-visible{`) ||
    t.includes(`.${tail}:active{`) || t.includes(`.group:hover .${tail}{`)
  if (!hasCompat) missing.push(sel)
}
console.log('color-mix 兜底规则数:', uncovered.size)
console.log('未被 compat 覆盖:', missing.length)
console.log(missing.join('\n'))
