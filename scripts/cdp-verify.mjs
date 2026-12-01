// Chrome 105 headless CDP 实测：列表加载 / 弹窗预览高度 / 弹窗深度图隔离 / settings 圆点
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CHROME = 'D:\\Program Files\\Google\\Chrome\\App\\chrome.exe'
const PORT = 9333
const BASE = 'http://127.0.0.1:5173'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
fs.mkdirSync('artifacts', { recursive: true })

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'c105-'))
const child = spawn(CHROME, [
  '--headless',
  '--disable-gpu',
  '--no-sandbox',
  '--hide-scrollbars',
  '--window-size=1440,900',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${userDataDir}`,
  `${BASE}/poses`,
], { stdio: 'ignore' })

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page' && t.url.includes('5173'))
      if (page?.webSocketDebuggerUrl) return page
    } catch {}
    await sleep(500)
  }
  throw new Error('no page target')
}

const target = await getTarget()
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true })
  ws.addEventListener('error', rej, { once: true })
})

let seq = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data)
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result)
  }
})
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method, params }))
  })

async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error('EVAL: ' + JSON.stringify(r.exceptionDetails).slice(0, 600))
  return r.result.value
}
async function waitFor(expr, timeout = 40000, label = expr) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try {
      if (await ev(expr)) return true
    } catch {}
    await sleep(400)
  }
  throw new Error('timeout: ' + label)
}

const report = {}
try {
  await send('Runtime.enable')
  await send('Page.enable')

  // ---- 1. 列表页 ----
  await waitFor(`document.querySelectorAll('img').length > 40`, 60000, 'list images')
  await sleep(5000)
  report.list = await ev(`(() => {
    const imgs = [...document.images]
    return {
      total: imgs.length,
      broken: imgs.filter(i => i.complete && i.naturalWidth === 0).length,
      pending: imgs.filter(i => !i.complete).length,
      sample: imgs.slice(0, 3).map(i => i.getAttribute('src'))
    }
  })()`)

  // ---- 2. 打开弹窗 ----
  report.clicked = await ev(`(() => {
    const img = [...document.images].find(i => {
      const r = i.getBoundingClientRect()
      return r.width > 80 && r.height > 80 && !i.closest('[role="dialog"]')
    })
    if (!img) return 'no-card-img'
    img.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    return 'ok'
  })()`)
  await waitFor(`!!document.querySelector('[role="dialog"]')`, 15000, 'dialog open')
  await sleep(2500)

  report.dialog = await ev(`(() => {
    const d = document.querySelector('[role="dialog"]')
    const dr = d.getBoundingClientRect()
    const imgs = [...d.querySelectorAll('img')].map(i => {
      const r = i.getBoundingClientRect()
      return { w: Math.round(r.width), h: Math.round(r.height), src: (i.getAttribute('src')||'').split('/').slice(-2).join('/') }
    })
    const big = imgs.filter(i => i.w > 200).sort((a,b) => b.h - a.h)[0]
    return { dialogH: Math.round(dr.height), dialogW: Math.round(dr.width), imgCount: imgs.length, mainImg: big || null }
  })()`)

  // ---- 3. 弹窗内切深度图：列表不应变化 ----
  report.listBefore = await ev(`[...document.images].filter(i => !i.closest('[role="dialog"]')).slice(0, 6).map(i => (i.getAttribute('src')||'').split('/').pop())`)
  report.toggleClick = await ev(`(() => {
    const d = document.querySelector('[role="dialog"]')
    const btn = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === '深度图')
    if (!btn) return 'no-btn:' + [...d.querySelectorAll('button')].map(b => b.textContent.trim()).join('|')
    btn.click()
    return 'ok'
  })()`)
  await sleep(2500)
  report.dialogAfterToggle = await ev(`(() => {
    const d = document.querySelector('[role="dialog"]')
    const imgs = [...d.querySelectorAll('img')].map(i => (i.getAttribute('src')||'').split('/').pop())
    const dl = d.querySelector('dd:last-of-type')?.textContent || ''
    return { dialogSrcs: imgs.slice(0, 4), label: d.textContent.includes('深度图 (Depth Map)') }
  })()`)
  report.listAfter = await ev(`[...document.images].filter(i => !i.closest('[role="dialog"]')).slice(0, 6).map(i => (i.getAttribute('src')||'').split('/').pop())`)

  const shot1 = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync('artifacts/dialog-105.png', Buffer.from(shot1.data, 'base64'))

  // ---- 4. settings 圆点 ----
  await ev(`(() => { location.href = '${BASE}/settings'; return 1 })()`)
  await waitFor(`document.querySelectorAll('button .size-2.rounded-full').length >= 5`, 30000, 'settings dots')
  await sleep(2000)
  report.settings = await ev(`(() => {
    return [...document.querySelectorAll('button')]
      .filter(b => b.querySelector('.size-2.rounded-full'))
      .map(b => {
        const dot = b.querySelector('.size-2.rounded-full')
        return {
          name: b.querySelector('.block.truncate')?.textContent || b.innerText.split('\\n')[0],
          dot: getComputedStyle(dot).backgroundColor,
          title: dot.getAttribute('title'),
          active: b.className.includes('border-primary ') || b.className.includes('bg-primary/6'),
          sub: b.querySelector('.text-xs')?.textContent
        }
      })
  })()`)
  const shot2 = await send('Page.captureScreenshot', { format: 'png' })
  fs.mkdirSync('artifacts', { recursive: true })
  fs.writeFileSync('artifacts/settings-105.png', Buffer.from(shot2.data, 'base64'))
} catch (err) {
  report.error = String(err.message || err)
} finally {
  try { ws.close() } catch {}
  child.kill()
  await sleep(500)
  try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
}

fs.mkdirSync('artifacts', { recursive: true })
fs.writeFileSync('artifacts/cdp-report.json', JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
