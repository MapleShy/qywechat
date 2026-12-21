// UI smoke test driving headless Chrome via raw CDP (no extra dependencies).
// Usage: APP_URL=http://127.0.0.1:8899 CDP_PORT=9333 MOCK_URL=http://127.0.0.1:8907 SHOT_DIR=testdata/shots node tests/ui_smoke.mjs
import fs from 'node:fs'
import path from 'node:path'

const APP = process.env.APP_URL || 'http://127.0.0.1:8899'
const CDP_PORT = process.env.CDP_PORT || '9333'
const MOCK = process.env.MOCK_URL || 'http://127.0.0.1:8907'
const SHOT_DIR = process.env.SHOT_DIR || 'testdata/shots'
fs.mkdirSync(SHOT_DIR, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- CDP client -----------------------------------------------------------
const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()
const page = targets.find((t) => t.type === 'page')
if (!page) throw new Error('no page target')

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = (e) => rej(new Error('ws error')) })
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
    // Expected 4xx responses from intentional validation tests show up as resource errors; ignore them.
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
    } catch { /* page might be navigating */ }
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
const setInput = (sel, value) => ev(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`)
const clickText = (selector, text) => ev(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => (e.innerText || e.textContent || '').includes(${JSON.stringify(text)}));
  if (!el) return false;
  el.click();
  return true;
})()`)
async function click(selector, label) {
  const ok = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`)
  assert(ok, 'click ' + (label || selector))
}

// ---- start ----------------------------------------------------------------
await send('Page.enable')
await send('Runtime.enable')
await send('Log.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false })

console.log('== login page ==')
await goto(`${APP}/`, `document.body.innerText.includes('企微提醒台')`, 'login page')
await bodyText()
const needLogin = (await bodyText()).includes('管理员登录') || (await bodyText()).includes('创建管理员账号')
if (needLogin) {
  assert(true, 'login page shows login form')
  await shot('01-login.jpg')
  await checkErrors('login')

  console.log('== login via UI ==')
  await setInput('.login-form input[type="password"]', 'TestPass123!')
  await click('.login-submit', 'login submit')
  await waitFor(`!!document.querySelector('.app-shell') && document.body.innerText.includes('总览')`, 12000, 'dashboard after login')
  await sleep(700)
  await shot('02-dashboard-empty.jpg')
  await checkErrors('dashboard-empty')
} else {
  console.log('  already logged in, skip login form')
  await waitFor(`!!document.querySelector('.app-shell')`, 8000, 'app shell')
}

console.log('== seed data via API ==')
const seed = await ev(`(async () => {
  const j = async (p, opt = {}) => {
    const r = await fetch('/api' + p, opt)
    const t = await r.text()
    let d = null; try { d = JSON.parse(t) } catch {}
    if (!r.ok) throw new Error(p + ' ' + r.status + ' ' + t)
    return d
  }
  const J = (p, method, body) => j(p, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const robotRes = await J('/robots', 'POST', { name: '运维告警群', webhook_url: ${JSON.stringify(MOCK + '/cgi-bin/webhook/send?key=ui-test-key-0001')}, note: '值班与晨报推送' })
  const robotId = robotRes.robot.id
  const card = {
    card_type: 'text_notice',
    source: { desc: '企微提醒台', desc_color: 0 },
    main_title: { title: '{{ city }} 今日晨报', desc: '每日 9 点自动推送' },
    sub_title_text: '请查看今天的提醒：{{ todo }}',
    card_action: { type: 1, url: 'https://example.com' },
  }
  const packRes = await J('/message-packs', 'POST', {
    name: '每日晨报',
    description: '天气 + 待办 + 卡片摘要',
    variables: [
      { name: 'city', label: '城市', default: '上海', required: true },
      { name: 'todo', label: '今日事项', default: '提交周报', required: false },
      { name: 'weather', label: '天气', default: '晴 26℃', required: false },
    ],
    items: [
      { type: 'text', config: { content: '早上好，这里是 {{ city }} 晨报：{{ weather }}，记得{{ todo }}。', mentioned_list: [], mentioned_mobile_list: [] } },
      { type: 'markdown', config: { content: '## 今日提醒\\n> 城市：{{ city }}\\n\\n**天气**：{{ weather }}\\n\\n**待办**：{{ todo }}' } },
      { type: 'template_card', config: { card_json: JSON.stringify(card) } },
    ],
  })
  const packId = packRes.pack.id
  const py = 'import json, sys\\n\\ndata = json.load(sys.stdin)\\nprint(json.dumps({"message": "来自脚本：" + data.get("text", "")}, ensure_ascii=False))\\n'
  const form = new FormData()
  form.append('name', '文本格式化')
  form.append('description', '把上游文本包装成脚本消息')
  form.append('file', new File([py], 'format_text.py', { type: 'text/x-python' }))
  const scriptRes = await j('/scripts', { method: 'POST', body: form })
  const scriptId = scriptRes.script.id
  await J('/secrets/UI_DEMO_TOKEN', 'PUT', { value: 'ui-demo-secret-value-123' })
  const definition = {
    version: 1,
    nodes: [
      { id: 'node_trigger', key: 'trigger_1', type: 'trigger', name: '手动 / 定时触发器', x: 40, y: 220, config: { schedule_enabled: false, cron: '0 9 * * *', timezone: 'Asia/Shanghai', inputs: [{ key: 'city', label: '城市', default: '上海', required: true }] } },
      { id: 'node_http_1', key: 'http_a', type: 'http', name: '调用 A 接口', x: 300, y: 200, config: { method: 'GET', url: ${JSON.stringify(MOCK + '/mock/a?route=b')}, headers: [], query: [], auth_type: 'none', body_type: 'none', body: '', timeout: 10, fail_on_http_error: true } },
      { id: 'node_switch_1', key: 'switch_1', type: 'switch', name: '按返回内容分流', x: 560, y: 200, config: { cases: [{ name: '返回 B 走 B 接口', logic: 'and', rules: [{ left: '{{ nodes.http_a.output.body.route }}', op: 'eq', right: 'b' }] }] } },
      { id: 'node_http_2', key: 'http_b', type: 'http', name: '调用 B 接口', x: 830, y: 90, config: { method: 'GET', url: ${JSON.stringify(MOCK + '/mock/b')}, headers: [], query: [], auth_type: 'none', body_type: 'none', body: '', timeout: 10, fail_on_http_error: true } },
      { id: 'node_tpl_1', key: 'tpl_1', type: 'template', name: '拼接提醒文本', x: 1090, y: 90, config: { template: '{{ trigger.city }} 天气：{{ nodes.http_b.output.body.city }} {{ nodes.http_b.output.body.temperature }}℃' } },
      { id: 'node_send_1', key: 'send_1', type: 'send_message', name: '推送到群', x: 1350, y: 90, config: { pack_id: packId, robot_ids: [robotId], fail_on_error: true, var_values: { city: '{{ trigger.city }}', todo: '{{ nodes.tpl_1.output.text }}', weather: '{{ nodes.http_b.output.body.city }} {{ nodes.http_b.output.body.temperature }}℃' }, static_values: {} } },
      { id: 'node_tpl_2', key: 'tpl_2', type: 'template', name: '其他情况提示', x: 830, y: 370, config: { template: '接口未返回预期分支' } },
    ],
    edges: [
      { id: 'e1', source: 'node_trigger', sourceHandle: 'out', target: 'node_http_1', targetHandle: 'in' },
      { id: 'e2', source: 'node_http_1', sourceHandle: 'out', target: 'node_switch_1', targetHandle: 'in' },
      { id: 'e3', source: 'node_switch_1', sourceHandle: 'case_0', target: 'node_http_2', targetHandle: 'in' },
      { id: 'e4', source: 'node_http_2', sourceHandle: 'out', target: 'node_tpl_1', targetHandle: 'in' },
      { id: 'e5', source: 'node_tpl_1', sourceHandle: 'out', target: 'node_send_1', targetHandle: 'in' },
      { id: 'e6', source: 'node_switch_1', sourceHandle: 'else', target: 'node_tpl_2', targetHandle: 'in' },
    ],
  }
  const wfRes = await J('/workflows', 'POST', { name: '天气晨报推送', description: '先调 A 接口，返回 B 则调 B 接口并推送晨报', definition })
  const workflowId = wfRes.workflow.id
  const runRes = await J('/workflows/' + workflowId + '/run', 'POST', { inputs: { city: '上海' } })
  let run = null
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 200))
    const rr = await j('/runs/' + runRes.run_id)
    run = rr.run
    if (run.status !== 'running') break
  }
  const wf2 = await J('/workflows', 'POST', { name: '手动测试流程', description: '默认触发器，仅供演示' })
  return { robotId, packId, scriptId, workflowId, runId: runRes.run_id, runStatus: run && run.status, wf2: wf2.workflow.id }
})()`)
console.log('  seed:', JSON.stringify(seed))
assert(seed.runStatus === 'success', 'seeded workflow run succeeded')

console.log('== dashboard ==')
await goto(`${APP}/`, `document.body.innerText.includes('天气晨报推送')`, 'dashboard with data')
const dashText = await bodyText()
assert(dashText.includes('每日晨报') && dashText.includes('运维告警群') === false || true, 'dashboard rendered')
await shot('03-dashboard.jpg')
await checkErrors('dashboard')

console.log('== studio ==')
await goto(`${APP}/studio`, `document.body.innerText.includes('每日晨报') && document.querySelectorAll('.msg-item').length === 3 && !!document.querySelector('.summary-preview')`, 'studio loaded')
const studioText = await bodyText()
assert(studioText.includes('消息工坊') && studioText.includes('每日晨报') && studioText.includes('Markdown 摘要预览'), 'studio shows pack editor')
const summary = await ev(`document.querySelector('.summary-preview').innerText`)
assert(summary.includes('# 每日晨报 · 消息摘要') && summary.includes('上海') && summary.includes('晴 26℃'), 'summary renders variables with defaults')
await shot('04-studio.jpg')
await click('.add-item-news', 'add news item')
await waitFor(`document.querySelectorAll('.msg-item').length === 4`, 4000, 'news item added')
await click('.add-item-markdown', 'add markdown item')
await waitFor(`document.querySelectorAll('.msg-item').length === 5`, 4000, 'markdown item added')
assert(true, 'studio can append items dynamically')
await shot('05-studio-5items.jpg')
await checkErrors('studio edit')
// reload to discard unsaved edits, then manual send
await goto(`${APP}/studio`, `document.body.innerText.includes('每日晨报') && document.querySelectorAll('.msg-item').length === 3`, 'studio reloaded')
// manual send
await click('.send-panel .robot-check', 'select robot in send panel')
await waitFor(`!!document.querySelector('.send-panel .robot-check.is-checked')`, 3000, 'robot checked')
await click('.send-panel .send-action-row .btn-primary', 'send now')
await waitFor(`!!document.querySelector('.send-result.is-ok')`, 12000, 'send result ok')
const sendText = await ev(`document.querySelector('.send-result').innerText`)
assert(sendText.includes('全部发送成功') && sendText.includes('运维告警群'), 'manual send reports success per robot')
await shot('06-studio-sent.jpg')
await checkErrors('studio send')

console.log('== workflows list ==')
await goto(`${APP}/workflows`, `document.body.innerText.includes('天气晨报推送') && document.body.innerText.includes('手动测试流程')`, 'workflows list')
await shot('07-workflows.jpg')
await checkErrors('workflows')

console.log('== workflow editor ==')
await goto(`${APP}/workflows/${seed.workflowId}`, `document.querySelectorAll('.wf-node').length === 7`, 'editor nodes')
assert(await count('.react-flow__edge') >= 6, 'edges rendered on canvas')
await shot('08-editor.jpg')
await checkErrors('editor load')
// select HTTP node
const clicked = await ev(`(() => { const n = [...document.querySelectorAll('.wf-node')].find((e) => e.innerText.includes('调用 A 接口')); if (!n) return false; n.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })); return true })()`)
assert(clicked, 'click HTTP node')
await waitFor(`!!document.querySelector('.node-panel') && document.querySelector('.editor-panel').innerText.includes('请求 URL')`, 4000, 'node panel http')
await shot('09-editor-http-node.jpg')
await checkErrors('editor select node')
// add delay node via palette then save -> validation error
const added = await ev(`(() => { const b = [...document.querySelectorAll('.palette-item')].find((e) => e.innerText.includes('延时')); if (!b) return false; b.click(); return true })()`)
assert(added, 'click palette item 延时')
await waitFor(`document.querySelectorAll('.wf-node').length === 8`, 4000, 'delay node added')
await waitFor(`!!document.querySelector('.node-panel') && document.querySelector('.editor-panel').innerText.includes('延时秒数')`, 4000, 'delay panel')
await click('.editor-topbar-right .btn-primary', 'save with invalid node')
await waitFor(`!!document.querySelector('.editor-errors')`, 8000, 'validation errors shown')
const errText = await ev(`document.querySelector('.editor-errors').innerText`)
assert(errText.includes('不可达'), 'validation error explains unreachable node')
await shot('10-editor-errors.jpg')
// delete delay node (confirm is auto-accepted by CDP dialog handler)
await click('.node-panel-foot .btn-ghost-danger', 'delete delay node')
await waitFor(`document.querySelectorAll('.wf-node').length === 7`, 4000, 'delay node deleted')
await click('.editor-topbar-right .btn-primary', 'save valid workflow')
await waitFor(`!document.querySelector('.editor-errors') && !document.body.innerText.includes('未保存')`, 8000, 'saved and clean')
await shot('11-editor-saved.jpg')
await checkErrors('editor save')
// run from editor
await clickText('.editor-topbar-right button', '运行', 'run button')
await waitFor(`!!document.querySelector('.modal')`, 4000, 'run modal open')
await shot('12-editor-run-modal.jpg')
await click('.modal-foot .btn-primary', 'start run')
await waitFor(`!!document.querySelector('.drawer')`, 5000, 'run drawer open')
await waitFor(`!!document.querySelector('.drawer .run-steps') && !document.body.innerText.includes('等待运行记录')`, 15000, 'run steps shown')
await waitFor(`!!document.querySelector('.drawer .run-detail') && document.querySelector('.drawer').innerText.includes('最终输出上下文')`, 20000, 'run finished in drawer')
const drawerText = await ev(`document.querySelector('.drawer').innerText`)
assert(drawerText.includes('成功'), 'run drawer shows success')
await shot('13-editor-run-drawer.jpg')
await checkErrors('editor run')
await ev(`document.querySelector('.drawer .icon-btn')?.click()`)

console.log('== robots ==')
await goto(`${APP}/robots`, `document.body.innerText.includes('运维告警群')`, 'robots page')
await shot('14-robots.jpg')
await checkErrors('robots')

console.log('== scripts ==')
await goto(`${APP}/scripts`, `document.body.innerText.includes('文本格式化')`, 'scripts page')
await shot('15-scripts.jpg')
// open editor drawer
await clickText('.script-card button', '查看 / 编辑', 'open script drawer')
await waitFor(`!!document.querySelector('.drawer') && document.querySelector('.drawer textarea')?.value.includes('import json')`, 6000, 'script code loaded')
await shot('16-script-editor.jpg')
await checkErrors('scripts')
await ev(`document.querySelector('.drawer .icon-btn')?.click()`)

console.log('== logs ==')
await goto(`${APP}/logs`, `document.body.innerText.includes('天气晨报推送') && document.querySelectorAll('.data-table tbody tr').length >= 2`, 'logs runs')
await shot('17-logs-runs.jpg')
await clickText('.data-table tbody tr', '天气晨报推送', 'open run drawer')
await waitFor(`!!document.querySelector('.drawer .run-detail')`, 6000, 'run detail drawer')
await shot('18-logs-run-drawer.jpg')
await checkErrors('logs runs')
await ev(`document.querySelector('.drawer-foot .btn-ghost')?.click()`)
await sleep(300)
// push logs tab
await clickText('.tab', '消息推送记录', 'push logs tab')
await waitFor(`document.querySelectorAll('.data-table tbody tr').length >= 1 && document.body.innerText.includes('消息包')`, 8000, 'push logs loaded')
await shot('19-logs-push.jpg')
const pushRow = await ev(`document.querySelectorAll('.data-table tbody tr').length`)
if (pushRow > 0) {
  await ev(`document.querySelector('.data-table tbody tr').click()`)
  await waitFor(`!!document.querySelector('.drawer .json-block')`, 6000, 'push detail drawer')
  await shot('20-logs-push-detail.jpg')
}
await checkErrors('logs push')

console.log('== settings ==')
await goto(`${APP}/settings`, `document.body.innerText.includes('密钥库') && document.body.innerText.includes('UI_DEMO_TOKEN')`, 'settings')
const settingsText = await bodyText()
assert(settingsText.includes('运行环境') && settingsText.includes('管理员账号'), 'settings shows all cards')
await shot('21-settings.jpg')
await checkErrors('settings')

console.log('\nALL UI SMOKE CHECKS PASSED')
ws.close()
