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

console.log('== run passing test ==')
await setValue('.script-test-panel textarea', '{"a": 5, "b": 3}')
await click('.script-test-run')
await waitFor(`!!document.querySelector('.script-test-result.is-ok')`, 12000, 'success result')
const okText = await ev(`document.querySelector('.script-test-result').innerText`)
assert(okText.includes('测试通过') && okText.includes('"sum": 8') && okText.includes('ms'), `sum result shown: ${okText.replace(/\\s+/g, ' ').slice(0, 120)}`)
await shot('40-script-test-ok.jpg')

console.log('== run failing test ==')
await setValue('.script-test-panel textarea', '{"a": "abc", "b": 3}')
await click('.script-test-run')
await waitFor(`!!document.querySelector('.script-test-result.is-bad')`, 12000, 'failure result')
const badText = await ev(`document.querySelector('.script-test-result').innerText`)
assert(badText.includes('测试失败') && badText.includes('参数 a 必须是数字'), 'script error surfaced in panel')
await shot('41-script-test-fail.jpg')

console.log('== invalid args JSON stays local ==')
await setValue('.script-test-panel textarea', '{bad json')
await click('.script-test-run')
await sleep(500)
assert((await ev(`document.querySelector('.script-test-result.is-bad')?.innerText || ''`)).includes('必须是数字'), 'invalid JSON not sent to server (result unchanged)')

await sleep(250)
if (pageErrors.length) throw new Error('page errors:\n' + pageErrors.join('\n'))
console.log('  ok: no console/runtime errors')
console.log('\nALL SCRIPT TEST UI CHECKS PASSED')
ws.close()
