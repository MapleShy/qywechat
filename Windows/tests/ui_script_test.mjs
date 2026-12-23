// UI smoke: script library inline test panel (test after upload without a workflow).
// Usage: APP_URL=http://127.0.0.1:8898 CDP_PORT=9333 SHOT_DIR=testdata/shots node tests/ui_script_test.mjs
import fs from 'node:fs'
import path from 'node:path'

const APP = process.env.APP_URL || 'http://127.0.0.1:8898'
const CDP_PORT = process.env.CDP_PORT || '9333'
const SHOT_DIR = process.env.SHOT_DIR || 'testdata/shots'
fs.mkdirSync(SHOT_DIR, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()
const page = targets.find((t) => t.type === 'page')
if (!page) throw new Error('no page target')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')) })
let seq = 0
const pending = new Map()
let pageErrors = []
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
    return
  }
  if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(`EXCEPTION: ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`)
  else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')
    if (!/favicon/.test(text)) pageErrors.push(`CONSOLE.ERROR: ${text}`)
  } else if (msg.method === 'Log.entryAdded') {
    const e = msg.params.entry
    if (e.level === 'error' && !/favicon/.test(e.url || '') && !/Failed to load resource/.test(e.text || '')) pageErrors.push(`LOG.ERROR: ${e.text} ${e.url || ''}`)
  }
}
function send(method, params = {}) {
  const id = ++seq
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
}
async function ev(expression) {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (res.exceptionDetails) throw new Error('eval failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text) + '\n' + expression.slice(0, 200))
  return res.result?.value
}
async function waitFor(expression, timeout = 12000, label = '') {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try { const v = await ev(expression); if (v) return v } catch { /* navigating */ }
    await sleep(150)
  }
  throw new Error(`waitFor timeout: ${label || expression}`)
}
async function goto(url, waitExpr, label) {
  pageErrors = []
  await send('Page.navigate', { url })
  await sleep(400)
  await waitFor(`document.readyState === 'complete'`, 10000, 'load')
  if (waitExpr) await waitFor(waitExpr, 12000, label || waitExpr)
  await sleep(400)
}
async function shot(name) {
  const res = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 })
  const file = path.join(SHOT_DIR, name)
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'))
  console.log('  shot:', file)
}
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); console.log('  ok:', msg) }
const setValue = (sel, value) => ev(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`)
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`)

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1050, deviceScaleFactor: 1, mobile: false })

await goto(`${APP}/scripts`, `document.readyState === 'complete'`, 'initial')
await sleep(600)
if (await ev(`!!document.querySelector('.login-shell')`)) {
  await setValue('input[autocomplete="username"]', 'admin')
  await setValue('input[type="password"]', 'TestPass123!')
  await click('button.login-submit')
  await sleep(700)
  await goto(`${APP}/scripts`, `document.querySelectorAll('.script-card').length >= 1`, 'scripts page')
}
await waitFor(`document.querySelectorAll('.script-card').length >= 1`, 12000, 'script cards')
assert((await ev(`document.querySelector('.script-card').innerText`)).includes('求和测试'), 'seeded script card rendered')
assert((await ev(`[...document.querySelectorAll('.script-card .script-actions button')].some(b => b.innerText.includes('测试'))`)), 'card has 测试 button')
await click('.script-card .script-actions .btn-primary')
await waitFor(`!!document.querySelector('.script-test-panel')`, 8000, 'test panel in drawer')
const panelText = await ev(`document.querySelector('.script-test-panel').innerText`)
assert(panelText.includes('测试脚本') && panelText.includes('测试参数') && panelText.includes('运行测试'), 'drawer test panel rendered with args + run button')
// panel scrolled into view when opened from 测试
const visible = await ev(`(() => { const r = document.querySelector('.script-test-panel').getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; })()`)
assert(visible, 'test panel scrolled into view')

const addParam = () => click('.script-test-panel .kv-editor .btn-dashed')
const setKv = (idx, k, v) => ev(`(() => {
  const rows = [...document.querySelectorAll('.script-test-panel .kv-row')];
  const row = rows[${idx}]; if (!row) return false;
  const inputs = row.querySelectorAll('input');
  const set = (el, val) => { const proto = HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })); };
  set(inputs[0], ${JSON.stringify(k)}); set(inputs[1], ${JSON.stringify(v)}); return true;
})()`)

console.log('== add params via key/value rows and run passing test ==')
assert(await addParam(), 'first 添加参数 button works')
assert(await addParam(), 'second 添加参数 button works')
assert(await ev(`document.querySelectorAll('.script-test-panel .kv-row').length === 2`), 'two parameter rows rendered')
assert(await setKv(0, 'a', '5'), 'param a filled')
assert(await setKv(1, 'b', '3'), 'param b filled')
await sleep(200)
assert((await ev(`document.querySelector('.script-test-panel').innerText`)).includes('{"a":5,"b":3}'), 'stdin JSON preview reflects typed params')
await click('.script-test-run')
await waitFor(`!!document.querySelector('.script-test-result.is-ok')`, 12000, 'success result')
const okText = await ev(`document.querySelector('.script-test-result').innerText`)
assert(okText.includes('测试通过') && okText.includes('"sum": 8') && okText.includes('ms'), `sum result shown: ${okText.replace(/\\s+/g, ' ').slice(0, 120)}`)
await shot('40-script-test-ok.jpg')

console.log('== run failing test ==')
assert(await setKv(0, 'a', 'abc'), 'param a changed to non-number')
await sleep(150)
await click('.script-test-run')
await waitFor(`!!document.querySelector('.script-test-result.is-bad')`, 12000, 'failure result')
const badText = await ev(`document.querySelector('.script-test-result').innerText`)
assert(badText.includes('测试失败') && badText.includes('参数 a 必须是数字'), 'script error surfaced in panel')
await shot('41-script-test-fail.jpg')

console.log('== script size limit in settings page ==')
await goto(`${APP}/settings`, `!!document.querySelector('.script-limit-card')`, 'settings page')
await waitFor(`!!document.querySelector('.script-limit-card input[type="number"]')`, 8000, 'limit input')
const initialKb = await ev(`document.querySelector('.script-limit-card input[type="number"]').value`)
assert(String(initialKb) === '512', 'default script limit 512KB shown in settings')
await setValue('.script-limit-card input[type="number"]', '0')
await click('.script-limit-card button[type="submit"]')
await sleep(300)
assert((await ev(`document.querySelector('.script-limit-card .form-error')?.innerText || ''`)).includes('1–51200'), 'out-of-range limit blocked locally')
await setValue('.script-limit-card input[type="number"]', '1024')
await click('.script-limit-card button[type="submit"]')
await waitFor(`(document.querySelector('.script-limit-card .card-hint')?.innerText || '').includes('1 MB')`, 8000, 'saved limit hint')
const savedLimit = await ev(`fetch('/api/settings', { credentials: 'same-origin' }).then(r => r.json()).then(d => d.script_max_bytes)`)
assert(savedLimit === 1048576, 'settings API returns 1MB after saving')
await shot('42-script-limit-setting.jpg')
await goto(`${APP}/scripts`, `document.querySelectorAll('.script-card').length >= 1`, 'scripts page after limit change')
assert((await ev(`document.querySelector('.page').innerText`)).includes('≤ 1 MB'), 'scripts page callout shows updated limit')

await sleep(250)
if (pageErrors.length) throw new Error('page errors:\n' + pageErrors.join('\n'))
console.log('  ok: no console/runtime errors')
console.log('\nALL SCRIPT TEST UI CHECKS PASSED')
ws.close()
