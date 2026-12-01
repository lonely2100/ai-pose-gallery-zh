// 生成 Chrome 105 兼容层：把 Tailwind 透明度工具类（color-mix）替换为明确的 rgba()
// 用法：node scripts/gen-chrome105-compat.mjs [distCssPath]
// 说明：颜色值取自构建产物中的真实变量值，保证与主色板一致。
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const cssDir = path.join(root, 'dist', 'assets')
let cssFile = process.argv[2]
if (!cssFile) {
  const cands = fs
    .readdirSync(cssDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => ({ f, m: fs.statSync(path.join(cssDir, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m)
  if (!cands.length) throw new Error('未找到构建产物 CSS，请先执行 vite build')
  cssFile = path.join(cssDir, cands[0].f)
}
const css = fs.readFileSync(cssFile, 'utf8')

/** 提取某个选择器块内的变量表 */
function readBlock(selector) {
  const idx = css.indexOf(selector + '{')
  if (idx < 0) return {}
  const start = idx + selector.length + 1
  const end = css.indexOf('}', start)
  const body = css.slice(start, end)
  const map = {}
  for (const m of body.matchAll(/--([\w-]+):([^;]+);/g)) {
    map[m[1]] = m[2].trim()
  }
  return map
}

const light = readBlock(':root')
const dark = readBlock('.dark')

function hexToRgb(v) {
  if (!v) return null
  const s = v.trim()
  if (s === 'transparent') return null
  let m = s.match(/^#([0-9a-f]{3})$/i)
  if (m) {
    const [r, g, b] = m[1].split('').map((c) => parseInt(c + c, 16))
    return [r, g, b]
  }
  m = s.match(/^#([0-9a-f]{6})$/i)
  if (m) {
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (m) return [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3])]
  return null
}

// 调色板颜色（主题无关）来自 Tailwind 输出的 --color-* 变量
// 注意：调色板定义在 @layer theme 的 :root,:host 块中，需全文件扫描
const palette = {}
for (const m of css.matchAll(/--color-([\w-]+):(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/g)) {
  if (!(m[1] in palette)) palette[m[1]] = m[2]
}

// 扫描源码中用到的「工具类-颜色/透明度」
const exts = new Set(['.tsx', '.ts', '.jsx', '.js', '.html'])
const files = []
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (exts.has(path.extname(e.name))) files.push(p)
  }
}
walk(path.join(root, 'src'))

const PROP = {
  bg: 'background-color',
  text: 'color',
  border: 'border-color',
  ring: '--tw-ring-color',
  stroke: 'stroke',
  outline: 'outline-color',
  fill: 'fill',
  divide: 'border-color',
}
const re = /\b(bg|text|border|ring|outline|stroke|fill|divide)-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/(\d{1,3})\b/g
// 带状态前缀的写法：hover:bg-primary/10、focus-visible:ring-ring/50 等
const reVariant =
  /\b(hover|focus|focus-visible|active|group-hover):(bg|text|border|ring|outline|stroke|fill)-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/(\d{1,3})\b/g
const combos = new Set()
const variantCombos = new Set()
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  for (const m of src.matchAll(reVariant)) variantCombos.add(`${m[1]}|${m[2]}|${m[3]}|${m[4]}`)
  for (const m of src.matchAll(re)) combos.add(`${m[1]}|${m[2]}|${m[3]}`)
}

const lines = []
const missing = []
lines.push('/* 自动生成：Chrome 105 不支持 color-mix()，此文件用 rgba() 兜底 Tailwind 透明度工具类 */')
lines.push('/* 重新生成：node scripts/gen-chrome105-compat.mjs（需先构建） */')

const sorted = [...combos].sort()
for (const key of sorted) {
  const [util, color, alphaRaw] = key.split('|')
  const prop = PROP[util]
  if (!prop) continue
  const alpha = Number(alphaRaw) / 100
  const isTheme = Object.prototype.hasOwnProperty.call(light, color)
  const lightVal = isTheme ? hexToRgb(light[color]) : hexToRgb(palette[color])
  const darkVal = isTheme ? hexToRgb(dark[color] || light[color]) : lightVal
  if (!lightVal) {
    missing.push(key)
    continue
  }
  const cls = `.${util}-${color}\\/${alphaRaw}`
  lines.push(`${cls}{${prop}:rgba(${lightVal[0]}, ${lightVal[1]}, ${lightVal[2]}, ${alpha})}`)
  if (darkVal && (darkVal[0] !== lightVal[0] || darkVal[1] !== lightVal[1] || darkVal[2] !== lightVal[2])) {
    lines.push(`.dark ${cls}{${prop}:rgba(${darkVal[0]}, ${darkVal[1]}, ${darkVal[2]}, ${alpha})}`)
  }
}

// 状态变体：hover:bg-primary/10 → .hover\:bg-primary\/10:hover
const VARIANT_SELECTOR = {
  hover: (c) => `${c}:hover`,
  focus: (c) => `${c}:focus`,
  'focus-visible': (c) => `${c}:focus-visible`,
  active: (c) => `${c}:active`,
  'group-hover': (c) => `.group:hover ${c}`,
}
for (const key of [...variantCombos].sort()) {
  const [variant, util, color, alphaRaw] = key.split('|')
  const prop = PROP[util]
  const makeSel = VARIANT_SELECTOR[variant]
  if (!prop || !makeSel) continue
  const alpha = Number(alphaRaw) / 100
  const isTheme = Object.prototype.hasOwnProperty.call(light, color)
  const lightVal = isTheme ? hexToRgb(light[color]) : hexToRgb(palette[color])
  const darkVal = isTheme ? hexToRgb(dark[color] || light[color]) : lightVal
  if (!lightVal) {
    missing.push(key)
    continue
  }
  const base = makeSel(`.${variant}\\:${util}-${color}\\/${alphaRaw}`)
  lines.push(`${base}{${prop}:rgba(${lightVal[0]}, ${lightVal[1]}, ${lightVal[2]}, ${alpha})}`)
  if (darkVal && (darkVal[0] !== lightVal[0] || darkVal[1] !== lightVal[1] || darkVal[2] !== lightVal[2])) {
    lines.push(`.dark ${base}{${prop}:rgba(${darkVal[0]}, ${darkVal[1]}, ${darkVal[2]}, ${alpha})}`)
  }
}

const out = path.join(root, 'src', 'compat-chrome105.css')
fs.writeFileSync(out, lines.join('\n') + '\n', 'utf8')
console.log(`wrote ${path.relative(root, out)}: ${sorted.length - missing.length} rules`)
