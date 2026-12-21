import { useEffect, useMemo, useState } from 'react'
import {
  Bot,
  FlaskConical,
  Info,
  PlayCircle,
  Plus,
  Trash2,
} from 'lucide-react'
import { api, errText } from '../api'
import { Field, JsonBlock, Spinner, Toggle, useToast } from './Ui.jsx'
import CronEditor, { inferCronValue } from './CronEditor.jsx'
import MessageItemEditor, { emptyItemConfig } from './MessageItemEditor.jsx'
import { MSG_LABEL, MSG_TYPES, NODE_TYPES, RULE_OPS, UNARY_OPS } from '../constants'
import { fmtDuration } from '../util'

// ---------------------------------------------------------------------------
// Derived helpers shared with the canvas
// ---------------------------------------------------------------------------
export function sourceHandles(node) {
  const t = node?.type
  if (['trigger', 'http', 'script', 'set_var', 'template', 'send_message', 'delay'].includes(t)) {
    return [{ id: 'out', label: '' }]
  }
  if (t === 'condition') {
    return [
      { id: 'true', label: '是' },
      { id: 'false', label: '否' },
    ]
  }
  if (t === 'switch') {
    const cases = node?.config?.cases || []
    return [
      ...cases.map((c, i) => ({ id: `case_${i}`, label: c?.name || `分支${i + 1}` })),
      { id: 'else', label: '否则' },
    ]
  }
  if (t === 'loop_start') {
    return [
      { id: 'body', label: '循环体' },
      { id: 'done', label: '完成' },
    ]
  }
  return []
}

export function nodeSummary(node, lookups = {}) {
  const c = node?.config || {}
  const trunc = (s, n = 30) => (String(s || '').length > n ? `${String(s).slice(0, n)}…` : String(s || ''))
  switch (node?.type) {
    case 'trigger':
      return c.schedule_enabled
        ? `定时 ${c.cron || ''} · ${c.timezone || 'Asia/Shanghai'}`
        : `手动运行${(c.inputs || []).length ? ` · ${c.inputs.length} 个输入` : ''}`
    case 'http':
      return `${c.method || 'GET'} ${trunc(c.url || '未填写 URL', 28)}`
    case 'script': {
      const s = (lookups.scripts || []).find((x) => x.id === c.script_id)
      return s ? `${s.name}（${s.runtime === 'node' ? 'Node.js' : 'Python'}）` : '未选择脚本'
    }
    case 'condition':
      return `${c.logic === 'or' ? '任一' : '全部'}满足 · ${(c.rules || []).length} 条规则`
    case 'switch':
      return `${(c.cases || []).length} 个分支 + 否则`
    case 'loop_start':
      if (c.mode === 'count') {
        const customCounter =
          (c.start !== undefined && c.start !== '' && String(c.start) !== '0') ||
          (c.step !== undefined && c.step !== '' && String(c.step) !== '1')
        return `固定次数 × ${c.count ?? 1}${customCounter ? `（${c.start ?? 0} 起，步长 ${c.step ?? 1}）` : ''}（上限 ${c.max_iterations ?? 200}）`
      }
      return `遍历 ${trunc(c.items || '未填写数组表达式', 24)}`
    case 'loop_end':
      return c.collect ? `收集 ${trunc(c.collect, 24)}` : '不收集结果'
    case 'set_var':
      return `${c.name || '未命名'} = ${trunc(c.value || '空', 20)}`
    case 'template':
      return trunc(c.template || '未填写模板', 30)
    case 'send_message': {
      const n = (c.robot_ids || []).length
      if (c.source === 'inline') {
        return `${MSG_LABEL[c.inline_type] || c.inline_type || '直接消息'}（直接编辑） → ${n} 个群`
      }
      const p = (lookups.packs || []).find((x) => x.id === c.pack_id)
      return `${p ? p.name : '未选择消息包'} → ${n} 个群`
    }
    case 'delay':
      return `等待 ${c.seconds ?? 0} 秒`
    default:
      return ''
  }
}

// ---------------------------------------------------------------------------
// Small reusable editors
// ---------------------------------------------------------------------------
function KvEditor({ pairs, onChange, addLabel = '添加一行', keyPlaceholder = '名称', valuePlaceholder = '值，支持 {{ 模板 }}' }) {
  const list = Array.isArray(pairs) ? pairs : []
  const patch = (idx, key, val) => onChange(list.map((p, i) => (i === idx ? { ...p, [key]: val } : p)))
  return (
    <div className="kv-editor">
      {list.map((p, idx) => (
        <div className="kv-row" key={idx}>
          <input className="input input-sm mono" value={p.key ?? ''} onChange={(e) => patch(idx, 'key', e.target.value)} placeholder={keyPlaceholder} spellCheck={false} />
          <input className="input input-sm" value={p.value ?? ''} onChange={(e) => patch(idx, 'value', e.target.value)} placeholder={valuePlaceholder} spellCheck={false} />
          <button type="button" className="icon-btn icon-btn-danger" title="删除这一行" onClick={() => onChange(list.filter((_, i) => i !== idx))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-xs btn-dashed" onClick={() => onChange([...list, { key: '', value: '' }])}>
        <Plus size={13} /> {addLabel}
      </button>
    </div>
  )
}

function RulesEditor({ rules, onChange }) {
  const list = Array.isArray(rules) && rules.length ? rules : [{ left: '', op: 'eq', right: '' }]
  const patch = (idx, key, val) => onChange(list.map((r, i) => (i === idx ? { ...r, [key]: val } : r)))
  return (
    <div className="rules-editor">
      {list.map((r, idx) => {
        const unary = UNARY_OPS.has(r.op)
        return (
          <div className="rule-row" key={idx}>
            <input
              className="input input-sm mono rule-left"
              value={r.left ?? ''}
              onChange={(e) => patch(idx, 'left', e.target.value)}
              placeholder="{{ nodes.http_1.output.body.status }}"
              spellCheck={false}
            />
            <select className="select select-sm rule-op" value={r.op || 'eq'} onChange={(e) => patch(idx, 'op', e.target.value)}>
              {RULE_OPS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            {unary ? (
              <span className="rule-unary">无需右值</span>
            ) : (
              <input
                className="input input-sm rule-right"
                value={r.right ?? ''}
                onChange={(e) => patch(idx, 'right', e.target.value)}
                placeholder="比较值，如 ok / 3 / true"
                spellCheck={false}
              />
            )}
            <button
              type="button"
              className="icon-btn icon-btn-danger"
              title="删除规则"
              disabled={list.length <= 1}
              onClick={() => onChange(list.filter((_, i) => i !== idx))}
            >
              <Trash2 size={14} />
            </button>
          </div>
        )
      })}
      <button type="button" className="btn btn-ghost btn-xs btn-dashed" onClick={() => onChange([...list, { left: '', op: 'eq', right: '' }])}>
        <Plus size={13} /> 添加规则
      </button>
    </div>
  )
}

function LogicSelect({ value, onChange }) {
  return (
    <div className="inline-field logic-row">
      <span>规则组合：</span>
      <select className="select select-sm" value={value || 'and'} onChange={(e) => onChange(e.target.value)}>
        <option value="and">全部满足（AND）</option>
        <option value="or">任一满足（OR）</option>
      </select>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Node forms
// ---------------------------------------------------------------------------
function TriggerForm({ cfg, setCfg, patch }) {
  const inputs = Array.isArray(cfg.inputs) ? cfg.inputs : []
  const cronValue = useMemo(
    () => inferCronValue(cfg.cron || '0 9 * * *', cfg.timezone || 'Asia/Shanghai'),
    [cfg.cron, cfg.timezone],
  )
  const patchInput = (idx, field, val) => setCfg({ inputs: inputs.map((it, i) => (i === idx ? { ...it, [field]: val } : it)) })
  return (
    <>
      <div className="panel-block">
        <Toggle
          checked={!!cfg.schedule_enabled}
          onChange={(v) => setCfg({ schedule_enabled: v })}
          label="启用定时触发"
          hint="关闭时只能手动运行；开启后调度器按 Cron 自动运行，并在保存后生成下一次执行时间。"
        />
      </div>
      {cfg.schedule_enabled && (
        <div className="panel-block">
          <div className="panel-block-title">定时计划</div>
          <CronEditor
            value={cronValue}
            onChange={(v) => setCfg({ cron: v.cron, timezone: v.timezone })}
            compact
          />
          <div className="field-hint panel-hint">使用变量默认值运行；错过的时间点不补跑，若上一次运行尚未结束本次会记为“已跳过”。</div>
        </div>
      )}
      <div className="panel-block">
        <div className="panel-block-title">输入变量（手动运行时可填写）</div>
        {inputs.length === 0 && <div className="muted-block">还没有输入变量。比如“日期”“城市”，在流程里用 <code>{'{{ trigger.日期 }}'}</code> 引用。</div>}
        {inputs.map((inp, idx) => (
          <div className="trigger-input-row" key={idx}>
            <div className="trigger-input-line">
              <input className="input input-sm mono" value={inp.key ?? ''} onChange={(e) => patchInput(idx, 'key', e.target.value.trim())} placeholder="变量名 name" />
              <input className="input input-sm" value={inp.label ?? ''} onChange={(e) => patchInput(idx, 'label', e.target.value)} placeholder="显示名" />
              <button type="button" className="icon-btn icon-btn-danger" title="删除输入" onClick={() => setCfg({ inputs: inputs.filter((_, i) => i !== idx) })}>
                <Trash2 size={14} />
              </button>
            </div>
            <div className="trigger-input-line">
              <input className="input input-sm" value={inp.default ?? ''} onChange={(e) => patchInput(idx, 'default', e.target.value)} placeholder="默认值（定时触发使用）" />
              <label className="var-required">
                <input type="checkbox" checked={!!inp.required} onChange={(e) => patchInput(idx, 'required', e.target.checked)} /> 必填
              </label>
            </div>
          </div>
        ))}
        <button type="button" className="btn btn-ghost btn-xs btn-dashed" onClick={() => setCfg({ inputs: [...inputs, { key: '', label: '', default: '', required: false }] })}>
          <Plus size={13} /> 添加输入
        </button>
      </div>
    </>
  )
}

function HttpForm({ cfg, setCfg }) {
  return (
    <>
      <div className="grid-2">
        <Field label="请求方法">
          <select className="select" value={cfg.method || 'GET'} onChange={(e) => setCfg({ method: e.target.value })}>
            {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </Field>
        <Field label="超时（秒）" hint="1–180">
          <input className="input" type="number" min={1} max={180} value={cfg.timeout ?? 20} onChange={(e) => setCfg({ timeout: e.target.value === '' ? '' : Number(e.target.value) })} />
        </Field>
      </div>
      <Field label="请求 URL" required hint="可用变量拼接，如 https://api.example.com/weather?city={{ trigger.city }}">
        <input className="input mono" value={cfg.url ?? ''} onChange={(e) => setCfg({ url: e.target.value })} placeholder="https://..." spellCheck={false} />
      </Field>
      <Field label="查询参数 Query" hint="会自动做 URL 编码；值支持 {{ 模板 }}">
        <KvEditor pairs={cfg.query} onChange={(v) => setCfg({ query: v })} addLabel="添加查询参数" keyPlaceholder="参数名" valuePlaceholder="值，支持 {{ 模板 }}" />
      </Field>
      <Field label="请求头 Headers" hint="值支持 {{ 模板 }}；Authorization / Cookie 等敏感头会脱敏记录">
        <KvEditor pairs={cfg.headers} onChange={(v) => setCfg({ headers: v })} addLabel="添加请求头" keyPlaceholder="Header 名" valuePlaceholder="值，支持 {{ 模板 }}" />
      </Field>
      <div className="grid-2">
        <Field label="认证方式">
          <select className="select" value={cfg.auth_type || 'none'} onChange={(e) => setCfg({ auth_type: e.target.value })}>
            <option value="none">无认证</option>
            <option value="bearer">Bearer Token</option>
            <option value="basic">Basic 用户名密码</option>
          </select>
        </Field>
        {cfg.auth_type === 'bearer' && (
          <Field label="Bearer Token" required hint="建议写 {{ secrets.XXX }}，不要明文写死">
            <input className="input mono" value={cfg.auth_token ?? ''} onChange={(e) => setCfg({ auth_token: e.target.value })} placeholder="{{ secrets.API_TOKEN }}" spellCheck={false} />
          </Field>
        )}
        {cfg.auth_type === 'basic' && (
          <>
            <Field label="用户名" required>
              <input className="input mono" value={cfg.auth_user ?? ''} onChange={(e) => setCfg({ auth_user: e.target.value })} spellCheck={false} />
            </Field>
            <Field label="密码" required hint="建议写 {{ secrets.XXX }}">
              <input className="input mono" value={cfg.auth_pass ?? ''} onChange={(e) => setCfg({ auth_pass: e.target.value })} placeholder="{{ secrets.PASS }}" spellCheck={false} />
            </Field>
          </>
        )}
      </div>
      <Field label="请求体类型">
        <select className="select" value={cfg.body_type || 'none'} onChange={(e) => setCfg({ body_type: e.target.value })}>
          <option value="none">无请求体</option>
          <option value="json">JSON（渲染后必须是合法 JSON）</option>
          <option value="raw">原始文本</option>
        </select>
      </Field>
      {cfg.body_type === 'json' && (
        <Field label="JSON 请求体" hint='支持 {{ 模板 }} 内嵌在 JSON 中；如果整段只有 {{ expr }} 会按原生类型带入'>
          <textarea
            className="input textarea code-area"
            rows={5}
            value={cfg.body ?? ''}
            onChange={(e) => setCfg({ body: e.target.value })}
            placeholder={'{\n  "city": "{{ trigger.city }}",\n  "n": {{ nodes.http_1.output.body.count }}\n}'}
            spellCheck={false}
          />
        </Field>
      )}
      {cfg.body_type === 'raw' && (
        <Field label="原始请求体">
          <textarea className="input textarea code-area" rows={4} value={cfg.body ?? ''} onChange={(e) => setCfg({ body: e.target.value })} spellCheck={false} />
        </Field>
      )}
      <div className="panel-block">
        <Toggle
          checked={cfg.fail_on_http_error !== false}
          onChange={(v) => setCfg({ fail_on_http_error: v })}
          label="HTTP 状态码 ≥ 400 时中止流程"
          hint="关闭后状态码 ≥ 400 仍继续执行，可从 output.status_code / output.body 自行判断。"
        />
      </div>
      <div className="ref-hint">
        输出：<code>{'nodes.别名.output.status_code'}</code>、<code>{'output.ok'}</code>、<code>{'output.body'}</code>（JSON 自动解析）、<code>{'output.headers'}</code>、<code>{'output.elapsed_ms'}</code>
      </div>
    </>
  )
}

function ScriptForm({ cfg, setCfg, scripts, onOpenScripts }) {
  return (
    <>
      <Field label="选择脚本" required hint={scripts.length ? '在“脚本库”上传 .py / .js；stdin 传入 JSON 参数，stdout 输出 JSON。' : '脚本库还是空的，请先到“脚本库”上传脚本。'}>
        <select className="select" value={cfg.script_id || ''} onChange={(e) => setCfg({ script_id: e.target.value })}>
          <option value="">— 请选择脚本 —</option>
          {scripts.map((s) => (
            <option key={s.id} value={s.id}>{s.name}（{s.filename} · {s.runtime === 'node' ? 'Node.js' : 'Python'}）</option>
          ))}
        </select>
      </Field>
      {!scripts.length && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenScripts}>前往脚本库</button>
      )}
      <Field label="脚本参数 args" hint="会作为 JSON 对象经 stdin 传入；值支持 {{ 模板 }}，整段是表达式时保留原生类型。">
        <KvEditor pairs={cfg.args} onChange={(v) => setCfg({ args: v })} addLabel="添加参数" keyPlaceholder="参数名" valuePlaceholder='值，如 {{ nodes.http_1.output.body }}' />
      </Field>
      <Field label="超时（秒）" hint="1–300；超时会终止脚本进程树">
        <input className="input" type="number" min={1} max={300} value={cfg.timeout ?? 30} onChange={(e) => setCfg({ timeout: e.target.value === '' ? '' : Number(e.target.value) })} />
      </Field>
      <div className="ref-hint">
        输出：<code>{'nodes.别名.output'}</code> 即脚本 stdout 解析出的 JSON；stdin 收到的是参数对象（如 <code>{'{"name":"世界"}'}</code>）。Node.js 运行时需要本机 PATH 里有 <code>node</code>。
      </div>
    </>
  )
}

function ConditionForm({ cfg, setCfg }) {
  return (
    <>
      <LogicSelect value={cfg.logic} onChange={(v) => setCfg({ logic: v })} />
      <Field label="判断规则" hint="左值写表达式如 {{ nodes.http_1.output.body.temp }}，数字/布尔/数组会自动解析比较。">
        <RulesEditor rules={cfg.rules} onChange={(v) => setCfg({ rules: v })} />
      </Field>
      <div className="ref-hint">
        出口：<b>是</b>（条件成立）与 <b>否</b>（不成立）；输出 <code>{'nodes.别名.output.result'}</code> 与逐条判断明细 <code>{'output.trace'}</code>。
      </div>
    </>
  )
}

function SwitchForm({ cfg, setCfg, onRemoveEdge }) {
  const cases = Array.isArray(cfg.cases) && cfg.cases.length ? cfg.cases : [{ name: '分支 1', logic: 'and', rules: [{ left: '', op: 'eq', right: '' }] }]
  const patchCase = (idx, patch) => setCfg({ cases: cases.map((c, i) => (i === idx ? { ...c, ...patch } : c)) })
  const removeCase = (idx) => {
    onRemoveEdge?.(`case_${idx}`)
    setCfg({ cases: cases.filter((_, i) => i !== idx) })
  }
  return (
    <>
      {cases.map((c, idx) => (
        <div className="switch-case" key={idx}>
          <div className="switch-case-head">
            <span className="switch-case-no">分支 {idx + 1}</span>
            <input
              className="input input-sm"
              value={c.name ?? ''}
              onChange={(e) => patchCase(idx, { name: e.target.value })}
              placeholder="分支名称（显示在出口上）"
            />
            <button
              type="button"
              className="icon-btn icon-btn-danger"
              title={cases.length <= 1 ? '至少保留一个分支' : '删除分支'}
              disabled={cases.length <= 1}
              onClick={() => removeCase(idx)}
            >
              <Trash2 size={14} />
            </button>
          </div>
          <LogicSelect value={c.logic} onChange={(v) => patchCase(idx, { logic: v })} />
          <RulesEditor rules={c.rules} onChange={(v) => patchCase(idx, { rules: v })} />
        </div>
      ))}
      {cases.length < 8 && (
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-dashed"
          onClick={() => setCfg({ cases: [...cases, { name: `分支 ${cases.length + 1}`, logic: 'and', rules: [{ left: '', op: 'eq', right: '' }] }] })}
        >
          <Plus size={13} /> 添加分支（{cases.length}/8）
        </button>
      )}
      <div className="ref-hint">
        按顺序匹配，<b>第一个成立的分支</b>生效，都不成立走 <b>否则</b> 出口。改名不会改变出口连接，删分支会移除该分支的连线。
      </div>
    </>
  )
}

function LoopStartForm({ cfg, setCfg }) {
  const mode = cfg.mode || 'foreach'
  return (
    <>
      <Field label="循环模式">
        <select className="select" value={mode} onChange={(e) => setCfg({ mode: e.target.value })}>
          <option value="foreach">ForEach：遍历一个数组</option>
          <option value="count">固定次数：循环 1…N</option>
        </select>
      </Field>
      {mode === 'foreach' ? (
        <Field label="要遍历的数组表达式" required hint="例：{{ nodes.http_1.output.body.list }} 或 {{ trigger.items }}；结果必须是数组。">
          <input className="input mono" value={cfg.items ?? ''} onChange={(e) => setCfg({ items: e.target.value })} placeholder="{{ nodes.http_1.output.body.items }}" spellCheck={false} />
        </Field>
      ) : (
        <>
          <Field label="循环次数" required hint="1–最大循环次数，可填数字或表达式，如 {{ trigger.count }}">
            <input className="input" value={cfg.count ?? 3} onChange={(e) => setCfg({ count: e.target.value })} placeholder="3" />
          </Field>
          <div className="grid-2">
            <Field label="起始值" hint="第 1 轮的计数器值，默认 0；可填数字或表达式">
              <input className="input" value={cfg.start ?? 0} onChange={(e) => setCfg({ start: e.target.value })} placeholder="0" />
            </Field>
            <Field label="步长" hint="每轮递增多少，默认 1；可填数字或表达式">
              <input className="input" value={cfg.step ?? 1} onChange={(e) => setCfg({ step: e.target.value })} placeholder="1" />
            </Field>
          </div>
        </>
      )}
      <div className="grid-2">
        <Field label="元素变量名" hint="默认 item">
          <input className="input mono" value={cfg.item_var ?? 'item'} onChange={(e) => setCfg({ item_var: e.target.value.trim() })} spellCheck={false} />
        </Field>
        <Field label="序号变量名" hint="默认 index，从 0 开始">
          <input className="input mono" value={cfg.index_var ?? 'index'} onChange={(e) => setCfg({ index_var: e.target.value.trim() })} spellCheck={false} />
        </Field>
      </div>
      <Field label="最大循环次数" hint="1–500；数组长度超过它会在运行时失败">
        <input className="input" type="number" min={1} max={500} value={cfg.max_iterations ?? 200} onChange={(e) => setCfg({ max_iterations: e.target.value === '' ? '' : Number(e.target.value) })} />
      </Field>
      <div className="ref-hint">
        <b>循环体</b> 出口连接每轮要重复执行的第一个节点，循环体末端放一个“循环结束”节点；“循环结束”会自动回到这里开始下一轮，全部结束后从 <b>完成</b> 出口继续。<br />
        循环体内可用 <code>{'{{ ' + (cfg.item_var || 'item') + ' }}'}</code>、<code>{'{{ ' + (cfg.index_var || 'index') + ' }}'}</code>、<code>{'{{ loop.index }}'}</code>。
        {mode === 'count' && (
          <>
            <br />
            <b>固定次数</b>：元素变量、序号变量与 <code>loop.index</code> 都是计数器，取值 = 起始值 + 轮次 × 步长（默认 0 起、步长 1，即 0、1、2…；起始 1、步长 1 即 1…N）。
          </>
        )}
      </div>
    </>
  )
}

function LoopEndForm({ cfg, setCfg }) {
  return (
    <>
      <Field label="收集表达式（可选）" hint="每轮结束时求值并追加到循环结果数组；留空表示不收集。例：{{ nodes.tpl_1.output.text }}">
        <input className="input mono" value={cfg.collect ?? ''} onChange={(e) => setCfg({ collect: e.target.value })} placeholder="{{ nodes.tpl_1.output.text }}" spellCheck={false} />
      </Field>
      <div className="ref-hint">
        循环结束后，循环开始节点的输出为 <code>{'nodes.循环别名.output.results'}</code>（收集到的数组）、<code>output.count</code>、<code>output.iterations</code>，可在“完成”出口之后使用。此节点没有出口。
      </div>
    </>
  )
}

function SetVarForm({ cfg, setCfg }) {
  return (
    <>
      <Field label="变量名" required hint="字母/数字/下划线，不能以数字开头；之后用 {{ vars.变量名 }} 引用">
        <input className="input mono" value={cfg.name ?? ''} onChange={(e) => setCfg({ name: e.target.value.trim() })} placeholder="例如 city_name" spellCheck={false} />
      </Field>
      <Field label="值类型">
        <select className="select" value={cfg.value_type || 'auto'} onChange={(e) => setCfg({ value_type: e.target.value })}>
          <option value="auto">自动（整段表达式保留原生类型）</option>
          <option value="string">字符串</option>
          <option value="number">数字</option>
          <option value="boolean">布尔</option>
          <option value="json">JSON</option>
        </select>
      </Field>
      <Field label="值 / 表达式" hint="可写 {{ nodes.http_1.output.body.msg }} 或带文字的模板如 “温度：{{ nodes.http_1.output.body.temp }}℃”">
        <textarea className="input textarea code-area" rows={3} value={cfg.value ?? ''} onChange={(e) => setCfg({ value: e.target.value })} spellCheck={false} />
      </Field>
      <div className="ref-hint">
        输出：<code>{'nodes.别名.output.value'}</code>；同时保存到变量表，后续节点可用 <code>{'{{ vars.' + (cfg.name || '变量名') + ' }}'}</code>。
      </div>
    </>
  )
}

function TemplateForm({ cfg, setCfg }) {
  return (
    <>
      <Field label="拼接模板" required hint="自由组合文字、变量与上游接口返回，支持换行">
        <textarea
          className="input textarea code-area"
          rows={7}
          value={cfg.template ?? ''}
          onChange={(e) => setCfg({ template: e.target.value })}
          placeholder={'【提醒】{{ trigger.title }}\n{{ nodes.http_1.output.body.summary }}\n温度：{{ nodes.http_1.output.body.temp }}℃'}
          spellCheck={false}
        />
      </Field>
      <div className="ref-hint">
        输出：<code>{'nodes.别名.output.text'}</code> 为拼好的字符串。整段只有一个表达式时，像是数字/数组也可以保持在 output.text 里（提示文本会转成文字）。
      </div>
    </>
  )
}

function SendMessageForm({ cfg, setCfg, packs, robots, packDetail, loadPackDetail, onOpenStudio, onOpenRobots }) {
  const source = cfg.source === 'inline' ? 'inline' : 'pack'
  const packId = source === 'pack' ? cfg.pack_id || '' : ''
  useEffect(() => {
    if (packId && (!packDetail || packDetail.id !== packId)) loadPackDetail?.(packId)
  }, [packId, packDetail, loadPackDetail])
  const robotIds = Array.isArray(cfg.robot_ids) ? cfg.robot_ids : []
  const variables = source === 'pack' && packDetail && packDetail.id === packId ? packDetail.variables || [] : []
  const varValues = cfg.var_values && typeof cfg.var_values === 'object' ? cfg.var_values : {}
  const toggleRobot = (id) => setCfg({ robot_ids: robotIds.includes(id) ? robotIds.filter((x) => x !== id) : [...robotIds, id] })
  const setVarValue = (name, value) => {
    const next = { ...varValues }
    if (value === '') delete next[name]
    else next[name] = value
    setCfg({ var_values: next })
  }
  const chosenPack = packs.find((p) => p.id === packId)
  const selectableRobots = robots.filter((r) => r.enabled || robotIds.includes(r.id))
  const inlineType = MSG_LABEL[cfg.inline_type] ? cfg.inline_type : 'text'
  const hasInlineConfig = cfg.inline_config && typeof cfg.inline_config === 'object'
  const inlineConfig = hasInlineConfig ? cfg.inline_config : emptyItemConfig(inlineType)
  const changeSource = (value) => {
    if (value === 'inline') {
      setCfg({ source: 'inline', inline_type: inlineType, inline_config: hasInlineConfig ? cfg.inline_config : emptyItemConfig(inlineType) })
    } else {
      setCfg({ source: 'pack' })
    }
  }
  const changeInlineType = (value) => setCfg({ inline_type: value, inline_config: emptyItemConfig(value) })
  return (
    <>
      <Field label="消息来源" required hint="简单消息直接在这里编辑即可；需要组合多条消息、复用或变量占位时用消息包。">
        <select className="select" value={source} onChange={(e) => changeSource(e.target.value)}>
          <option value="inline">直接编辑单条消息（不需要消息包）</option>
          <option value="pack">引用消息包（消息工坊里保存的组合消息）</option>
        </select>
      </Field>

      {source === 'pack' ? (
        <>
          <Field label="消息包" required hint={packs.length ? '在“消息工坊”里创建并保存消息包；一个包可包含多条不同类型的消息。' : '还没有消息包，请先到“消息工坊”创建一个。'}>
            <select className="select" value={packId} onChange={(e) => setCfg({ pack_id: e.target.value, var_values: {} })}>
              <option value="">— 请选择消息包 —</option>
              {packs.map((p) => (
                <option key={p.id} value={p.id}>{p.name}（{p.item_count} 条消息{p.variable_count ? ` · ${p.variable_count} 变量` : ''}）</option>
              ))}
            </select>
          </Field>
          {!packs.length && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenStudio}>前往消息工坊</button>
          )}
          {packId && !chosenPack && <div className="form-error">所选消息包已不存在，请重新选择。</div>}
          {chosenPack && (
            <div className="callout callout-sm">
              <Info size={15} />
              <div>
                该消息包包含 <b>{chosenPack.item_count}</b> 条消息：{(chosenPack.types || []).map((t) => ({ text: '文本', markdown: 'Markdown', markdown_v2: 'Markdown V2', image: '图片', news: '图文', file: '文件', voice: '语音', template_card: '模板卡片' }[t] || t)).join(' → ')}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <Field label="消息类型" required>
            <select className="select" value={inlineType} onChange={(e) => changeInlineType(e.target.value)}>
              {MSG_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label} · {t.desc}</option>
              ))}
            </select>
          </Field>
          <div className="inline-msg-editor">
            <MessageItemEditor
              item={{ id: 'inline-message', type: inlineType, config: inlineConfig }}
              onChange={(next) => setCfg({ inline_config: next })}
            />
          </div>
          <div className="callout callout-sm">
            <Info size={15} />
            <div>
              消息内容随工作流保存、不占用消息包；发送时会渲染 <code>{'{{ ... }}'}</code>，
              可用 <code>{'{{ trigger.输入名 }}'}</code>、<code>{'{{ vars.变量名 }}'}</code>、<code>{'{{ 循环变量 }}'}</code>、
              <code>{'{{ nodes.节点别名.output... }}'}</code>、<code>{'{{ secrets.名称 }}'}</code>。切换消息类型会清空已填内容。
            </div>
          </div>
        </>
      )}

      <Field label="目标群机器人" required hint="可多选，按顺序逐群发送；机器人 20 条/分钟，超出自动排队。">
        {selectableRobots.length === 0 ? (
          <div className="form-error">还没有已启用的群机器人。<button type="button" className="link-btn" onClick={onOpenRobots}>去添加</button></div>
        ) : (
          <div className="robot-check-list">
            {selectableRobots.map((r) => {
              const checked = robotIds.includes(r.id)
              return (
                <button type="button" key={r.id} className={`robot-check ${checked ? 'is-checked' : ''}`} onClick={() => toggleRobot(r.id)}>
                  <span className="robot-check-box">{checked ? '✓' : ''}</span>
                  <Bot size={14} />
                  <span>{r.name}{r.enabled ? '' : '（已停用）'}</span>
                </button>
              )
            })}
          </div>
        )}
      </Field>
      {source === 'pack' && variables.length > 0 && (
        <div className="panel-block">
          <div className="panel-block-title">消息包变量绑定</div>
          <div className="field-hint panel-hint">为每个变量填一个模板，发送时会先渲染再注入消息包。留空则使用消息包里的默认值。</div>
          {variables.map((v) => (
            <Field key={v.name} label={`${v.label || v.name}${v.required ? '（必填）' : ''}`} hint={`占位符 {{${v.name}}}${v.default ? ` · 默认：${v.default}` : ''}`}>
              <input
                className="input mono"
                value={varValues[v.name] ?? ''}
                onChange={(e) => setVarValue(v.name, e.target.value)}
                placeholder={`{{ nodes.http_1.output.body.${v.name} }} 或 {{ trigger.${v.name} }}`}
                spellCheck={false}
              />
            </Field>
          ))}
        </div>
      )}
      <div className="panel-block">
        <Toggle
          checked={cfg.fail_on_error !== false}
          onChange={(v) => setCfg({ fail_on_error: v })}
          label="有任何消息发送失败时中止流程"
          hint="关闭后仍继续后续节点，发送结果明细在节点输出里。"
        />
      </div>
      <div className="ref-hint">
        输出：<code>{'nodes.别名.output.ok'}</code>、<code>sent</code>、<code>failed</code>、<code>results</code>（每个群每条消息的状态）。
        {source === 'inline' && (
          <>
            <br />
            推送记录里来源记为「工作流」，消息包列显示「流程内消息」。
          </>
        )}
      </div>
    </>
  )
}

function DelayForm({ cfg, setCfg }) {
  return (
    <>
      <Field label="延时秒数" required hint="0–300 秒，支持 {{ 模板 }} 表达式">
        <input className="input" value={cfg.seconds ?? 3} onChange={(e) => setCfg({ seconds: e.target.value })} placeholder="3" />
      </Field>
      <div className="ref-hint">用于给接口或群机器人限流留出间隔。输出：<code>{'nodes.别名.output.slept_seconds'}</code>。</div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Panel shell with single-node test
// ---------------------------------------------------------------------------
const TESTABLE = new Set(['http', 'script', 'condition', 'switch', 'set_var', 'template'])
const DEFAULT_TEST_CTX = '{\n  "trigger": {},\n  "vars": {},\n  "nodes": {}\n}'

export default function NodePanel(props) {
  const { node, onChange, onDelete, workflowId } = props
  const toast = useToast()
  const meta = NODE_TYPES[node.type] || {}
  const cfg = node.config || {}
  const setCfg = (patch) => onChange({ config: { ...cfg, ...patch } })
  const [testOpen, setTestOpen] = useState(false)
  const [testCtx, setTestCtx] = useState(DEFAULT_TEST_CTX)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)

  useEffect(() => {
    setTestOpen(false)
    setTestResult(null)
    setTestCtx(DEFAULT_TEST_CTX)
  }, [node.id])

  const runTest = async () => {
    let context = {}
    if (testCtx.trim()) {
      try {
        context = JSON.parse(testCtx)
      } catch (e) {
        toast(`测试上下文不是合法 JSON：${e.message}`, 'error')
        return
      }
    }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await api('/workflows/test-node', { method: 'POST', body: { workflow_id: workflowId, node, context } })
      setTestResult(res)
      if (res.ok) toast('节点测试成功')
      else toast(res.error || '节点测试失败', 'error')
    } catch (e) {
      setTestResult({ ok: false, error: errText(e) })
      toast(errText(e), 'error')
    } finally {
      setTesting(false)
    }
  }

  const handleDelete = () => {
    if (node.type === 'trigger') {
      toast('触发器是流程入口，不能删除', 'error')
      return
    }
    if (window.confirm(`确定删除节点「${node.name || meta.label}」吗？与它相连的连线也会一并删除。`)) onDelete?.()
  }

  return (
    <div className="node-panel">
      <div className="node-panel-head">
        <span className="node-panel-type" style={{ background: meta.color || '#5b8cff' }}>
          {(NODE_TYPES[node.type]?.label) || node.type}
        </span>
        <span className="node-panel-desc">{meta.desc}</span>
      </div>

      <div className="panel-block">
        <div className="grid-2">
          <Field label="节点名称">
            <input className="input" value={node.name ?? ''} onChange={(e) => onChange({ name: e.target.value })} maxLength={60} />
          </Field>
          <Field label="变量别名" required hint="节点输出的引用名">
            <input className="input mono" value={node.key ?? ''} onChange={(e) => onChange({ key: e.target.value.trim() })} placeholder="例如 http_1" spellCheck={false} />
          </Field>
        </div>
        <div className="field-hint panel-hint">
          在后续节点里用 <code>{'{{ nodes.' + (node.key || '别名') + '.output }}'}</code> 引用它的输出。
        </div>
      </div>

      {node.type === 'trigger' && <TriggerForm cfg={cfg} setCfg={setCfg} patch={onChange} />}
      {node.type === 'http' && <HttpForm cfg={cfg} setCfg={setCfg} />}
      {node.type === 'script' && <ScriptForm cfg={cfg} setCfg={setCfg} scripts={props.scripts || []} onOpenScripts={props.onOpenScripts} />}
      {node.type === 'condition' && <ConditionForm cfg={cfg} setCfg={setCfg} />}
      {node.type === 'switch' && <SwitchForm cfg={cfg} setCfg={setCfg} onRemoveEdge={props.onRemoveEdge} />}
      {node.type === 'loop_start' && <LoopStartForm cfg={cfg} setCfg={setCfg} />}
      {node.type === 'loop_end' && <LoopEndForm cfg={cfg} setCfg={setCfg} />}
      {node.type === 'set_var' && <SetVarForm cfg={cfg} setCfg={setCfg} />}
      {node.type === 'template' && <TemplateForm cfg={cfg} setCfg={setCfg} />}
      {node.type === 'send_message' && (
        <SendMessageForm
          cfg={cfg}
          setCfg={setCfg}
          packs={props.packs || []}
          robots={props.robots || []}
          packDetail={props.packDetail}
          loadPackDetail={props.loadPackDetail}
          onOpenStudio={props.onOpenStudio}
          onOpenRobots={props.onOpenRobots}
        />
      )}
      {node.type === 'delay' && <DelayForm cfg={cfg} setCfg={setCfg} />}

      {/* single-node test */}
      <div className="panel-block test-block">
        <div className="panel-block-title">
          <FlaskConical size={14} /> 单节点测试
        </div>
        {TESTABLE.has(node.type) ? (
          <>
            {!testOpen ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTestOpen(true)}>
                <PlayCircle size={14} /> 设置测试上下文并测试
              </button>
            ) : (
              <>
                <Field label="测试上下文（JSON，可选）" hint='引用上游输出时，在这里手工提供 {"trigger":{...},"vars":{...},"nodes":{"http_1":{"output":{...}}}}；不会读取真实运行记录，也不会写入日志。'>
                  <textarea className="input textarea code-area" rows={5} value={testCtx} onChange={(e) => setTestCtx(e.target.value)} spellCheck={false} />
                </Field>
                <div className="test-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={runTest} disabled={testing}>
                    {testing ? <Spinner size={13} /> : <PlayCircle size={14} />} 测试此节点
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setTestOpen(false); setTestResult(null) }} disabled={testing}>收起</button>
                </div>
              </>
            )}
            {testResult && (
              <div className={`test-result ${testResult.ok ? 'is-ok' : 'is-bad'}`}>
                <div className="test-result-head">
                  <b>{testResult.ok ? '测试成功' : '测试失败'}</b>
                  {testResult.ok && testResult.handle && <span>出口：<code>{testResult.handle}</code></span>}
                  {testResult.ok && testResult.duration_ms !== undefined && <span>{fmtDuration(testResult.duration_ms)}</span>}
                </div>
                {testResult.error && <div className="form-error">{testResult.error}</div>}
                {testResult.ok && (
                  <>
                    <div className="io-label">输出</div>
                    <JsonBlock data={testResult.output} maxHeight={220} />
                    <div className="io-label">输入 / 请求</div>
                    <JsonBlock data={testResult.input} maxHeight={180} />
                  </>
                )}
                {!testResult.ok && testResult.output && (
                  <>
                    <div className="io-label">失败时的输出</div>
                    <JsonBlock data={testResult.output} maxHeight={180} />
                  </>
                )}
                {testResult.note && <div className="field-hint">{testResult.note}</div>}
              </div>
            )}
          </>
        ) : (
          <div className="field-hint">
            {node.type === 'send_message'
              ? '发送消息节点会真实推送并写入日志，请用顶部的“运行”测试完整流程。'
              : node.type === 'trigger'
                ? '触发器是流程入口，由“运行”或定时调度触发；可切换到“运行”面板查看输入。'
                : '此节点类型需在完整流程中执行（循环开始/结束与延时依赖运行上下文），请用顶部的“运行”。'}
          </div>
        )}
      </div>

      <div className="node-panel-foot">
        <button type="button" className="btn btn-ghost btn-sm btn-ghost-danger" onClick={handleDelete} disabled={node.type === 'trigger'}>
          <Trash2 size={14} /> 删除节点
        </button>
      </div>
    </div>
  )
}
