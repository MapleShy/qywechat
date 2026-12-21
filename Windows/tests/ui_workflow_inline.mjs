// UI smoke: workflow editor loop count (start/step) form + inline send_message editor (no pack needed).
// Usage: APP_URL=http://127.0.0.1:8899 CDP_PORT=9333 WORKFLOW_ID=... SHOT_DIR=testdata/shots node tests/ui_workflow_inline.mjs
import fs from 'node:fs'
import path from 'node:path'

const APP = process.env.APP_URL || 'http://127.0.0.1:8899'
const CDP_PORT = process.env.CDP_PORT || '9333'
const WF_ID = process.env.WORKFLOW_ID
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
const clickNodeByText = (text) => ev(`(() => { const el = [...document.querySelectorAll('.wf-node')].find(e => (e.innerText||'').includes(${JSON.stringify(text)})); if (!el) return false; const r = el.getBoundingClientRect(); const t = el.querySelector('.wf-node-title, .wf-node-name') || el; t.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.x + 20, clientY: r.y + 20 })); return true; })()`)

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false })

await goto(`${APP}/workflows/${WF_ID}`, `document.readyState === 'complete'`, 'initial')
await sleep(700)
if (await ev(`!!document.querySelector('.login-shell')`)) {
  await setValue('input[autocomplete="username"]', 'admin')
  await setValue('input[type="password"]', 'TestPass123!')
  await click('button.login-submit')
  await sleep(700)
  await goto(`${APP}/workflows/${WF_ID}`, `document.querySelectorAll('.wf-node').length >= 3 && !document.body.innerText.includes('正在读取工作流与画布')`, 'editor loaded')
}
await waitFor(`document.querySelectorAll('.wf-node').length >= 3`, 12000, 'canvas nodes')
assert((await ev(`document.querySelector('.react-flow').innerText`)).includes('直接编辑'), 'send node summary shows inline source on canvas')

console.log('== loop_start count form ==')
assert(await clickNodeByText('计数循环'), 'click loop node')
await waitFor(`document.querySelector('.node-panel')?.innerText.includes('起始值')`, 5000, 'loop panel')
const loopText = await ev(`document.querySelector('.node-panel').innerText`)
assert(loopText.includes('步长') && loopText.includes('固定次数'), 'loop count form has 起始值 / 步长')
const startVal = await ev(`(() => { const f = [...document.querySelectorAll('.node-panel .field')].find(x => x.innerText.includes('起始值')); return f?.querySelector('input')?.value })()`)
const stepVal = await ev(`(() => { const f = [...document.querySelectorAll('.node-panel .field')].find(x => x.innerText.includes('步长')); return f?.querySelector('input')?.value })()`)
assert(startVal === '1' && stepVal === '1', `seeded start/step shown (${startVal}/${stepVal})`)
await shot('32-loop-count-panel.jpg')

console.log('== inline send_message form ==')
assert(await clickNodeByText('直接发'), 'click send node')
await waitFor(`document.querySelector('.node-panel')?.innerText.includes('消息来源')`, 5000, 'send panel')
const panelText = await ev(`document.querySelector('.node-panel').innerText`)
assert(panelText.includes('直接编辑单条消息') && !panelText.includes('消息包变量绑定'), 'inline source selected, no pack binding UI')
const taVal = await ev(`document.querySelector('.node-panel textarea')?.value || ''`)
assert(taVal.includes('当前计数'), `inline text content loaded: ${taVal}`)
await setValue('.node-panel textarea', '当前计数：{{ i }}（改编后）')
await sleep(200)
const saveRes = await ev(`(async () => {
  const btns = [...document.querySelectorAll('button')];
  const save = btns.find(b => (b.innerText || '').trim() === '保存');
  if (!save) return 'no-save-btn';
  save.click();
  await new Promise(r => setTimeout(r, 900));
  const r = await fetch('/api/workflows/${WF_ID}', { credentials: 'same-origin' });
  const j = await r.json();
  const n = (j.workflow?.definition?.nodes || []).find(x => x.type === 'send_message');
  return JSON.stringify({ status: r.status, content: n?.config?.inline_config?.content, source: n?.config?.source });
})()`)
console.log('  save result:', saveRes)
assert(typeof saveRes === 'string' && saveRes.includes('改编后') && saveRes.includes('"source":"inline"'), 'inline content persisted via save')
await shot('33-inline-panel.jpg')
await sleep(200)
if (pageErrors.length) throw new Error('page errors:\n' + pageErrors.join('\n'))
console.log('  ok: no console/runtime errors')
console.log('\nALL WORKFLOW INLINE UI CHECKS PASSED')
ws.close()
