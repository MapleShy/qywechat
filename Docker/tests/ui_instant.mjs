// Focused UI smoke test for the 即时消息 page, driving headless Chrome via raw CDP.
// Usage: APP_URL=http://127.0.0.1:8899 CDP_PORT=9333 SHOT_DIR=testdata/shots node tests/ui_instant.mjs
import fs from 'node:fs'
import path from 'node:path'

const APP = process.env.APP_URL || 'http://127.0.0.1:8899'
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
let dialogs = []
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
    return
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(`EXCEPTION: ${d.exception?.description || d.text}`)
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    if (msg.params.type === 'error') {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')
      if (!/favicon/.test(text)) pageErrors.push(`CONSOLE.ERROR: ${text}`)
    }
  } else if (msg.method === 'Log.entryAdded') {
    const e = msg.params.entry
    if (e.level === 'error' && !/favicon/.test(e.url || '') && !/Failed to load resource/.test(e.text || '')) pageErrors.push(`LOG.ERROR: ${e.text} ${e.url || ''}`)
  } else if (msg.method === 'Page.javascriptDialogOpening') {
    dialogs.push(msg.params.message)
    send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
  }
}
function send(method, params = {}) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function ev(expression) {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (res.exceptionDetails) throw new Error('eval failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text) + '\n' + expression.slice(0, 200))
  return res.result?.value
}
async function waitFor(expression, timeout = 10000, label = '') {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try {
      const v = await ev(expression)
      if (v) return v
    } catch { /* navigating */ }
    await sleep(150)
  }
  throw new Error(`waitFor timeout: ${label || expression}`)
}
async function goto(url, waitExpr, label) {
  pageErrors = []
  dialogs = []
  await send('Page.navigate', { url })
  await sleep(350)
  await waitFor(`document.readyState === 'complete'`, 10000, 'load ' + url)
  if (waitExpr) await waitFor(waitExpr, 12000, label || waitExpr)
  await sleep(450)
}
async function shot(name) {
  const res = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 })
  const file = path.join(SHOT_DIR, name)
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'))
  console.log('  shot:', file)
}
function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg)
  console.log('  ok:', msg)
}
async function checkErrors(label) {
  await sleep(250)
  if (pageErrors.length) {
    console.log('  page errors on ' + label + ':\n   - ' + pageErrors.join('\n   - '))
    throw new Error(`page errors on ${label}`)
  }
  console.log('  ok: no console/runtime errors on ' + label)
}
const bodyText = () => ev('document.body.innerText')
const count = (sel) => ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`)
const setValue = (sel, value) => ev(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`)
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`)

await send('Page.enable')
await send('Runtime.enable')
await send('Log.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })

await goto(`${APP}/instant`, `document.readyState === 'complete'`, 'initial load')
await sleep(700)
if (await ev(`!!document.querySelector('.login-shell')`) || !(await ev(`!!document.querySelector('.instant-type-bar')`))) {
  await waitFor(`!!document.querySelector('.login-shell') || !!document.querySelector('.instant-type-bar')`, 8000, 'login or app shell')
  if (await ev(`!!document.querySelector('.login-shell')`)) {
    await setValue('input[autocomplete="username"]', 'admin')
    await setValue('input[type="password"]', 'TestPass123!')
    await click('button.login-submit')
    await sleep(600)
  }
  await goto(`${APP}/instant`, `!!document.querySelector('.instant-type-bar')`, 'instant page after login')
}

console.log('== instant page layout ==')
assert((await bodyText()).includes('即时消息'), 'sidebar/header shows 即时消息')
assert((await count('.instant-type-btn')) === 8, '8 message type buttons rendered')
assert((await count('.robot-check')) >= 1, 'enabled robots listed for sending')
assert((await bodyText()).includes('文本 · 消息内容'), 'text editor shown by default')

console.log('== edit + keep drafts across type switches ==')
await setValue('.instant-editor-card textarea', '即时消息 UI 测试 <@all>')
await click('.instant-type-btn.instant-type-markdown')
await waitFor(`document.querySelector('.instant-editor-card .section-title')?.innerText.includes('Markdown')`, 4000, 'markdown editor')
await setValue('.instant-editor-card textarea', '# 即时播报\n> 来自即时消息页')
await click('.instant-type-btn.instant-type-text')
await sleep(200)
const textBack = await ev(`document.querySelector('.instant-editor-card textarea')?.value || ''`)
assert(textBack.includes('即时消息 UI 测试'), 'text draft preserved after switching type')
await click('.instant-type-btn.instant-type-news')
await waitFor(`document.querySelectorAll('.news-item').length >= 1`, 4000, 'news editor')
await shot('30-instant-news.jpg')

console.log('== send validation (empty content) ==')
await click('.instant-type-btn.instant-type-text')
await sleep(150)
// ensure robot selected
if ((await count('.robot-check.is-checked')) === 0) await click('.robot-check')
await setValue('.instant-editor-card textarea', '')
await click('.instant-send-btn')
await waitFor(`!!document.querySelector('.instant-result.is-bad')`, 8000, 'validation error panel')
assert((await bodyText()).includes('文本消息内容不能为空'), 'empty text error surfaced from server')

console.log('== send instant markdown ==')
await click('.instant-type-btn.instant-type-markdown')
await sleep(200)
if ((await count('.robot-check.is-checked')) === 0) await click('.robot-check')
await click('.instant-send-btn')
await waitFor(`!!document.querySelector('.instant-result.is-ok')`, 10000, 'success panel')
const okText = await bodyText()
assert(okText.includes('发送成功') && okText.includes('成功 1 个群'), 'instant markdown sent successfully to selected robot')
await shot('31-instant-sent.jpg')
await checkErrors('instant page')

console.log('== push log source ==')
await goto(`${APP}/logs?tab=push`, `!!document.querySelector('.logs-toolbar')`, 'push logs tab')
await waitFor(`document.body.innerText.includes('即时消息')`, 6000, 'instant source label in push logs')
assert((await bodyText()).includes('即时消息'), 'push log row shows source 即时消息')
await checkErrors('logs page')

console.log('\nALL INSTANT UI SMOKE CHECKS PASSED')
ws.close()
