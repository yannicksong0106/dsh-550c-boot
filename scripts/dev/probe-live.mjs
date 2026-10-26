/**
 * 真机探针：起一个 web 实例，用 CDP 打开它，验证「插件在真实应用里能用」。
 *
 * 和 harness 的分工：harness 验的是 bundle 在受控页面里的行为；
 * 这个探针验的是**真实 DSH + 真实 profile（含皮肤）**下的三件事：
 *
 *   ① 片头：挂载 → 首帧撤退 → 7 秒内拆干净
 *   ② 设置页：三个页签都在，且每页都真的有行
 *   ③ 控制台：没有 [dsh-550c-boot] 的报错
 *
 * 用法（先起实例，从输出里取 token）：
 *   node "C:\...\@deepseek-ai\dsh\lib\bin.js" --profile web --port 3850 --no-open
 *   node scripts/dev/probe-live.mjs <token> 3850
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const TOKEN = process.argv[2]
const PORT = process.argv[3]
const DBG = 9771
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1000',
  '--remote-debugging-port=' + DBG, '--user-data-dir=' + process.env.TEMP + '/pl' + Date.now(), 'about:blank'],
  { stdio: 'ignore', windowsHide: true })

let target = null
for (let i = 0; i < 60 && target === null; i += 1) {
  try {
    const list = await (await fetch('http://127.0.0.1:' + DBG + '/json/list')).json()
    target = list.find((e) => e.type === 'page' && e.webSocketDebuggerUrl) ?? null
  } catch { /* not up */ }
  if (target === null) await sleep(300)
}
if (target === null) { console.log('no page'); process.exit(1) }

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => { ws.onopen = r })
let id = 0
const waiting = new Map()
const errors = []
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.method === 'Runtime.exceptionThrown') errors.push('EXC ' + String(m.params.exceptionDetails.text).slice(0, 200))
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
    if (text.includes('550c')) errors.push('console.error ' + text.slice(0, 260))
  }
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.result); waiting.delete(m.id) }
}
const send = (method, params = {}) => new Promise((res) => { id += 1; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })) })
const val = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r?.exceptionDetails) return 'EXC ' + String(r.exceptionDetails.text).slice(0, 160)
  return r?.result?.value
}

await send('Page.enable'); await send('Runtime.enable')
await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/?token=' + TOKEN })

await sleep(1200)
const atStart = await val("JSON.stringify({host: document.querySelectorAll('.dsh550c-host').length, first: document.documentElement.classList.contains('dsh550c-first'), bootCard: !!document.querySelector('[data-dsh-boot]')})")
console.log('1.2s  :', atStart)

await sleep(6000)
const atEnd = await val("JSON.stringify({host: document.querySelectorAll('.dsh550c-host').length, first: document.documentElement.classList.contains('dsh550c-first'), state: window.__dsh550cState || null, skin: String(window.__dsh550cSkinVersion)})")
console.log('7.2s  :', atEnd)

// 打开设置：先找账号菜单，再找「设置」
const clickByText = async (text) => val("(() => { const all = [...document.querySelectorAll('button,[role=menuitem],a,div,span')]; const el = all.reverse().find((e) => e.offsetParent !== null && (e.textContent || '').trim() === " + JSON.stringify(text) + "); if (!el) return 'no'; el.click(); return 'ok' })()")
console.log('账号菜单:', await val("(() => { const el = [...document.querySelectorAll('[aria-label]')].find((e) => /账号|账户|account/i.test(e.getAttribute('aria-label'))); if (!el) return 'no'; el.click(); return 'ok' })()"))
await sleep(900)
console.log('设置    :', await clickByText('设置'))
await sleep(1500)
console.log('550C    :', await clickByText('550C'))
await sleep(1200)

const panel = await val("(() => { const rows = document.querySelectorAll('.dsh550c-row').length; const segs = document.querySelectorAll('.dsh550c-seg').length; const card = document.querySelector('.dsh550c-panel-card'); const tabs = [...document.querySelectorAll('.dsh550c-panel-frame button')].map((b) => (b.textContent || '').trim()); return JSON.stringify({rows, segs, cardLen: card ? card.innerText.length : -1, tabs, text: card ? card.innerText.replace(/\\s+/g, ' ').slice(0, 220) : null}) })()")
console.log('panel  :', panel)
// 切到 boot 自己的两个 tab，逐页读行
const clickTab = async (label) => val("(() => { const el = [...document.querySelectorAll('.dsh550c-panel-frame button')].find((b) => (b.textContent || '').trim() === " + JSON.stringify(label) + "); if (!el) return 'no'; el.click(); return 'ok' })()")
const readTab = async () => val("(() => { const card = document.querySelector('.dsh550c-panel-card'); const rows = card ? card.querySelectorAll('.dsh550c-row').length : -1; const segs = card ? card.querySelectorAll('.dsh550c-seg').length : -1; const inputs = card ? card.querySelectorAll('.dsh550c-input').length : -1; const titles = card ? [...card.querySelectorAll('.dsh550c-row-title')].map((n) => n.textContent.trim()) : []; return JSON.stringify({rows, segs, inputs, titles, len: card ? card.innerText.length : -1}) })()")

console.log('tab 开机动画 click:', await clickTab('550C 开机动画'))
await sleep(1200)
console.log('tab 开机动画   :', await readTab())
console.log('tab UEG click :', await clickTab('UEG 登录界面'))
await sleep(1200)
console.log('tab UEG       :', await readTab())
console.log('tab 外观 click:', await clickTab('外观'))
await sleep(900)
console.log('tab 外观      :', await readTab())

// ── 二维码端到端：填链接 → 生成 → 读状态与 localStorage → 清除 ──
console.log('QR tab  :', await clickTab('UEG 登录界面'))
await sleep(900)
const setInput = async (placeholder, text) => val("(() => { const el = [...document.querySelectorAll('input')].find((i) => i.placeholder === " + JSON.stringify(placeholder) + "); if (!el) return 'no'; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, " + JSON.stringify(text) + "); el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()")
const clickButton = async (label) => val("(() => { const el = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === " + JSON.stringify(label) + " && b.offsetParent !== null); if (!el) return 'no'; el.click(); return 'ok' })()")
const qrStatus = async () => val("(() => { const rows = [...document.querySelectorAll('.dsh550c-row')]; const row = rows.find((r) => (r.textContent || '').includes('身份卡二维码')); if (!row) return 'no-row'; const span = row.querySelector('.dsh550c-row-text span'); return span ? span.textContent.trim() : 'no-span' })()")

console.log('QR 输入 :', await setInput('链接 / 文本，留空＝默认装饰码', 'https://example.com/550c'))
await sleep(400)
console.log('QR 生成 :', await clickButton('生成'))
await sleep(2500)
console.log('QR 状态 :', await qrStatus())
console.log('QR 存储 :', await val("(() => { const v = localStorage.getItem('dsh-550c-boot:login-qr'); return v ? v.slice(0, 12) + '… (' + v.length + ' chars)' : 'EMPTY' })()"))
console.log('QR 清除 :', await clickButton('清除'))
await sleep(800)
console.log('QR 清除后:', await qrStatus())

// ── 图片识别：页内生成二维码 PNG → 构造 File → 触发 change → 读状态 ──
const imageResult = await val("(async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms)); if (typeof window.qrcode !== 'function') { await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/ueg/assets/qrcode-gen.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s) }) } const qr = window.qrcode(0, 'M'); qr.addData('https://example.com/from-image', 'Byte'); qr.make(); const n = qr.getModuleCount(), scale = 8, margin = 4, size = (n + margin * 2) * scale; const c = document.createElement('canvas'); c.width = size; c.height = size; const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size); ctx.fillStyle = '#000'; for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (qr.isDark(y, x)) ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale); const url = c.toDataURL('image/png'); const row = [...document.querySelectorAll('.dsh550c-row')].find((r) => (r.textContent || '').includes('身份卡二维码')); if (!row) return 'no-row'; const input = row.querySelector('input[type=file]'); if (!input) return 'no-input'; const blob = await (await fetch(url)).blob(); const file = new File([blob], 'qr-test.png', { type: 'image/png' }); const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); await wait(50); return 'dispatched' })()")
console.log('QR 图片注入:', imageResult)
await sleep(5000)
console.log('QR 图片状态:', await qrStatus())
console.log('QR 回填内容:', await val("(() => { const el = [...document.querySelectorAll('input')].find((i) => i.placeholder === '链接 / 文本，留空＝默认装饰码'); return el ? el.value : 'no-input' })()"))

// ── 头像上传：构造 File → 触发 change → 看预览与存储 ──
const photoResult = await val(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const c = document.createElement('canvas'); c.width = 64; c.height = 64
  const ctx = c.getContext('2d'); ctx.fillStyle = '#e8a020'; ctx.fillRect(0, 0, 64, 64)
  const blob = await (await fetch(c.toDataURL('image/png'))).blob()
  const file = new File([blob], 'avatar.png', { type: 'image/png' })
  const input = [...document.querySelectorAll('input[type=file]')].find((i) => i.closest('.dsh550c-card-fields'))
  if (!input) return 'no-input'
  const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(900)
  const preview = [...document.querySelectorAll('img')].some((i) => i.alt === '头像预览')
  const saved = localStorage.getItem('dsh-550c-boot:login-photo')
  return JSON.stringify({ preview, saved: saved ? saved.slice(0, 24) + '… (' + saved.length + ' chars)' : 'EMPTY' })
})()`)
console.log('头像上传  :', photoResult)

console.log('errors :', errors.length ? JSON.stringify(errors.slice(0, 6), null, 1) : '(none containing 550c)')

browser.kill()
