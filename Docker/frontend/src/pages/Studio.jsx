import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  Bot,
  CalendarClock,
  CheckCircle2,
  ClipboardCopy,
  FilePlus2,
  Info,
  MessageSquareText,
  Plus,
  Save,
  Send,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react'
import { api, errText } from '../api'
import {
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  Spinner,
  Toggle,
  useToast,
} from '../components/Ui.jsx'
import { MSG_ICONS, NODE_ICONS } from '../components/icons.jsx'
import MessageItemEditor from '../components/MessageItemEditor.jsx'
import CronEditor, { DEFAULT_CRON_VALUE } from '../components/CronEditor.jsx'
import { MSG_LABEL, MSG_TYPES } from '../constants'
import { fmtTime, prettyCron, uid } from '../util'

function newItem(type) {
  let config = {}
  if (type === 'text') config = { content: '', mentioned_list: [], mentioned_mobile_list: [] }
  else if (type === 'markdown' || type === 'markdown_v2') config = { content: '' }
  else if (type === 'image' || type === 'file' || type === 'voice') config = { media_ref: '', media_name: '' }
  else if (type === 'news') config = { articles: [{ title: '', description: '', url: '', picurl: '' }] }
  else if (type === 'template_card') config = { card_json: '' }
  return { id: uid('item'), type, config }
}

function emptyDraft() {
  return {
    id: null,
    name: '',
    description: '',
    items: [newItem('text')],
    variables: [],
  }
}

function draftFromPack(pack) {
  return {
    id: pack.id,
    name: pack.name || '',
    description: pack.description || '',
    items: (pack.items || []).map((it) => ({ id: it.id || uid('item'), type: it.type, config: it.config || {} })),
    variables: (pack.variables || []).map((v) => ({
      name: v.name || '',
      label: v.label || '',
      default: v.default || '',
      required: !!v.required,
    })),
  }
}

// ---------------------------------------------------------------------------
// Item type icon per pack summary
// ---------------------------------------------------------------------------
function TypeDots({ types }) {
  const counts = {}
  for (const t of types || []) counts[t] = (counts[t] || 0) + 1
  return (
    <span className="type-dots">
      {Object.entries(counts).map(([t, n]) => {
        const Icon = MSG_ICONS[t] || MessageSquareText
        return (
          <span key={t} className="type-dot" title={`${MSG_LABEL[t] || t} × ${n}`}>
            <Icon size={12} />
            {n > 1 ? `×${n}` : ''}
          </span>
        )
      })}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Schedule modal: turn the current saved pack into trigger(schedule) -> send_message
// ---------------------------------------------------------------------------
function ScheduleModal({ open, onClose, pack, robots, onCreated }) {
  const toast = useToast()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [robotIds, setRobotIds] = useState([])
  const [cronValue, setCronValue] = useState(DEFAULT_CRON_VALUE)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(pack ? `${pack.name} 定时推送` : '')
    setRobotIds([])
    setCronValue(DEFAULT_CRON_VALUE)
    setError('')
  }, [open, pack])

  const enabledRobots = robots.filter((r) => r.enabled)
  const requiredWithoutDefault = (pack?.variables || []).filter((v) => v.required && !String(v.default || '').trim())

  const toggleRobot = (id) => {
    setRobotIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }

  const submit = async () => {
    setError('')
    if (!name.trim()) return setError('请填写工作流名称')
    if (!robotIds.length) return setError('请至少选择一个目标群机器人')
    if (!String(cronValue.cron || '').trim()) return setError('请填写 Cron 表达式')
    if (requiredWithoutDefault.length) {
      return setError(`定时触发使用变量的默认值：必填变量 ${requiredWithoutDefault.map((v) => v.label || v.name).join('、')} 还没有默认值，请回到消息包补上默认值或取消必填`)
    }
    setCreating(true)
    try {
      const triggerInputs = (pack.variables || []).map((v) => ({
        key: v.name,
        label: v.label || v.name,
        default: v.default || '',
        required: !!v.required,
      }))
      const varValues = {}
      for (const v of pack.variables || []) varValues[v.name] = `{{ trigger.${v.name} }}`
      const definition = {
        version: 1,
        nodes: [
          {
            id: 'node_trigger',
            key: 'trigger_1',
            type: 'trigger',
            name: '定时触发器',
            x: 80,
            y: 200,
            config: {
              schedule_enabled: true,
              cron: cronValue.cron,
              timezone: cronValue.timezone || 'Asia/Shanghai',
              inputs: triggerInputs,
            },
          },
          {
            id: 'node_send',
            key: 'send_1',
            type: 'send_message',
            name: '发送消息',
            x: 440,
            y: 200,
            config: {
              pack_id: pack.id,
              robot_ids: robotIds,
              fail_on_error: true,
              var_values: varValues,
              static_values: {},
            },
          },
        ],
        edges: [{ id: 'edge_trigger_send', source: 'node_trigger', sourceHandle: 'out', target: 'node_send', targetHandle: 'in' }],
      }
      const res = await api('/workflows', { method: 'POST', body: { name: name.trim(), description: `由消息工坊「${pack.name}」生成`, definition } })
      toast('定时工作流已创建，可在画布里继续修改')
      onCreated?.(res.workflow)
      onClose?.()
      navigate(`/workflows/${res.workflow.id}`)
    } catch (e) {
      setError(errText(e))
    } finally {
      setCreating(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={creating ? undefined : onClose}
      title="一键设为定时"
      subtitle={pack ? `为消息包「${pack.name}」生成一个 触发器(定时) → 发送消息 的工作流，可继续在画布中编辑。` : ''}
      width={620}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={creating}>取消</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={creating}>
            {creating ? <Spinner size={14} /> : <CalendarClock size={15} />}
            创建并打开编辑器
          </button>
        </>
      }
    >
      <div className="form-stack">
        <Field label="工作流名称" required>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="例如：每日晨报推送" />
        </Field>
        <Field label="目标群机器人" required hint={enabledRobots.length ? '可多选；按选择顺序逐个群发送消息包里的每条消息。' : '还没有可用的群机器人，请先到“群机器人”页面添加并启用。'}>
          {enabledRobots.length ? (
            <div className="robot-check-list">
              {enabledRobots.map((r) => {
                const checked = robotIds.includes(r.id)
                return (
                  <button type="button" key={r.id} className={`robot-check ${checked ? 'is-checked' : ''}`} onClick={() => toggleRobot(r.id)}>
                    <span className="robot-check-box">{checked ? '✓' : ''}</span>
                    <Bot size={14} />
                    <span>{r.name}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="form-error">没有已启用的群机器人</div>
          )}
        </Field>
        <div className="field">
          <span className="field-label">定时计划</span>
          <CronEditor value={cronValue} onChange={setCronValue} />
        </div>
        {(pack?.variables || []).length > 0 && (
          <div className="callout callout-sm">
            <Info size={15} />
            <div>
              消息包的 {pack.variables.length} 个变量会映射为触发器输入（默认值取自变量默认值），发送时用 <code>{'{{ trigger.变量名 }}'}</code> 注入。
              {requiredWithoutDefault.length > 0 && (
                <div className="form-error">必填变量 {requiredWithoutDefault.map((v) => v.label || v.name).join('、')} 缺少默认值，定时触发将无法通过校验。</div>
              )}
            </div>
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function Studio() {
  const toast = useToast()
  const [packs, setPacks] = useState([])
  const [robots, setRobots] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState(emptyDraft)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const [previewValues, setPreviewValues] = useState({})
  const [summary, setSummary] = useState('')
  const [summaryError, setSummaryError] = useState('')
  const [summaryLoading, setSummaryLoading] = useState(false)

  const [sendRobotIds, setSendRobotIds] = useState([])
  const [sendValues, setSendValues] = useState({})
  const [sending, setSending] = useState(false)
  const [sendResult, setSendResult] = useState(null)

  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [savedPack, setSavedPack] = useState(null)

  const draftRef = useRef(draft)
  draftRef.current = draft

  const patchDraft = useCallback((patch) => {
    setDraft((d) => {
      const next = typeof patch === 'function' ? patch(d) : { ...d, ...patch }
      return next
    })
    setDirty(true)
  }, [])

  const resetTransient = () => {
    setPreviewValues({})
    setSendValues({})
    setSendRobotIds([])
    setSendResult(null)
    setSummary('')
    setSummaryError('')
  }

  const loadPacks = useCallback(async (preferId = null) => {
    const res = await api('/message-packs')
    const list = res.packs || []
    setPacks(list)
    return list
  }, [])

  const openPack = useCallback(async (id) => {
    setLoadingDetail(true)
    try {
      const res = await api(`/message-packs/${id}`)
      const d = draftFromPack(res.pack)
      setDraft(d)
      setSavedPack(res.pack)
      setDirty(false)
      resetTransient()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoadingDetail(false)
    }
  }, [toast])

  const refreshAll = useCallback(async () => {
    setLoading(true)
    try {
      const [list, robotRes] = await Promise.all([loadPacks(), api('/robots')])
      setRobots(robotRes.robots || [])
      if (list.length) {
        await openPack(list[0].id)
      } else {
        setDraft(emptyDraft())
        setSavedPack(null)
        setDirty(false)
      }
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [loadPacks, openPack, toast])

  useEffect(() => {
    refreshAll()
  }, [refreshAll])

  const enabledRobots = useMemo(() => robots.filter((r) => r.enabled), [robots])

  // ---- summary preview ---------------------------------------------------
  useEffect(() => {
    const tm = setTimeout(async () => {
      const d = draft
      if (!d.items?.length) {
        setSummary('')
        setSummaryError('')
        return
      }
      setSummaryLoading(true)
      try {
        const res = await api('/message-packs/summary', {
          method: 'POST',
          body: { name: d.name || '未命名消息包', items: d.items, variables: d.variables, values: previewValues },
        })
        setSummary(res.markdown || '')
        setSummaryError('')
      } catch (e) {
        setSummary('')
        setSummaryError(errText(e))
      } finally {
        setSummaryLoading(false)
      }
    }, 450)
    return () => clearTimeout(tm)
  }, [draft, previewValues])

  // ---- pack actions -------------------------------------------------------
  const startNew = () => {
    setDraft(emptyDraft())
    setSavedPack(null)
    setDirty(true)
    resetTransient()
  }

  const selectPack = async (id) => {
    if (id === draft.id) return
    if (dirty && !window.confirm('当前消息包有未保存的修改，确定切换吗？')) return
    await openPack(id)
  }

  const save = async () => {
    const d = draft
    if (!d.name.trim()) {
      toast('请填写消息包名称', 'error')
      return
    }
    if (!d.items.length) {
      toast('至少添加一条消息', 'error')
      return
    }
    setSaving(true)
    try {
      const body = { name: d.name.trim(), description: d.description, items: d.items, variables: d.variables }
      const res = d.id
        ? await api(`/message-packs/${d.id}`, { method: 'PUT', body })
        : await api('/message-packs', { method: 'POST', body })
      const pack = res.pack
      const nextDraft = draftFromPack(pack)
      setDraft(nextDraft)
      setSavedPack(pack)
      setDirty(false)
      const list = await loadPacks()
      if (!list.some((p) => p.id === pack.id)) await loadPacks()
      toast(`「${pack.name}」已保存`)
    } catch (e) {
      toast(errText(e), 'error', '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const doDelete = async () => {
    if (!draft.id) return
    setDeleting(true)
    try {
      await api(`/message-packs/${draft.id}`, { method: 'DELETE' })
      toast('消息包已删除')
      setRemoving(false)
      const list = await loadPacks()
      if (list.length) await openPack(list[0].id)
      else {
        setDraft(emptyDraft())
        setSavedPack(null)
        setDirty(false)
        resetTransient()
      }
    } catch (e) {
      toast(errText(e), 'error', '无法删除')
      setRemoving(false)
    } finally {
      setDeleting(false)
    }
  }

  // ---- item editing -------------------------------------------------------
  const patchItem = (idx, next) => {
    patchDraft((d) => ({ ...d, items: d.items.map((it, i) => (i === idx ? next : it)) }))
  }

  const changeItemType = (idx, type) => {
    const old = draft.items[idx]
    if (old.type === type) return
    const hasContent = JSON.stringify(old.config || {}) !== JSON.stringify(newItem(old.type).config)
    if (hasContent && !window.confirm(`切换为「${MSG_LABEL[type]}」会清空该条消息当前内容，确定吗？`)) return
    patchItem(idx, newItem(type))
  }

  const moveItem = (idx, dir) => {
    const target = idx + dir
    if (target < 0 || target >= draft.items.length) return
    patchDraft((d) => {
      const items = [...d.items]
      const [it] = items.splice(idx, 1)
      items.splice(target, 0, it)
      return { ...d, items }
    })
  }

  const removeItem = (idx) => {
    patchDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== idx) }))
  }

  const addItem = (type) => {
    patchDraft((d) => ({ ...d, items: [...d.items, newItem(type)] }))
  }

  // ---- variables ----------------------------------------------------------
  const addVariable = () => {
    patchDraft((d) => ({ ...d, variables: [...d.variables, { name: '', label: '', default: '', required: false }] }))
  }
  const patchVariable = (idx, patch) => {
    patchDraft((d) => ({ ...d, variables: d.variables.map((v, i) => (i === idx ? { ...v, ...patch } : v)) }))
  }
  const removeVariable = (idx) => {
    patchDraft((d) => ({ ...d, variables: d.variables.filter((_, i) => i !== idx) }))
  }

  // ---- manual send --------------------------------------------------------
  const toggleSendRobot = (id) => {
    setSendRobotIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }

  const sendNow = async () => {
    if (!draft.id) {
      toast('请先保存消息包，再手动发送', 'error')
      return
    }
    if (dirty) {
      toast('有未保存的修改，请先保存后再发送', 'error')
      return
    }
    if (!sendRobotIds.length) {
      toast('请至少选择一个目标群机器人', 'error')
      return
    }
    const missing = draft.variables.filter((v) => v.required && !String(sendValues[v.name] ?? v.default ?? '').trim())
    if (missing.length) {
      toast(`请填写必填变量：${missing.map((v) => v.label || v.name).join('、')}`, 'error')
      return
    }
    setSending(true)
    setSendResult(null)
    try {
      const res = await api(`/message-packs/${draft.id}/send`, {
        method: 'POST',
        body: { robot_ids: sendRobotIds, variables: sendValues },
      })
      setSendResult(res.result)
      if (res.result?.ok) toast(`已发送 ${res.result.sent} 条消息全部成功`, 'success')
      else toast(`发送完成：成功 ${res.result?.sent ?? 0} 条，失败 ${res.result?.failed ?? 0} 条`, 'error', '部分消息发送失败')
    } catch (e) {
      toast(errText(e), 'error', '发送失败')
      setSendResult({ ok: false, failed: 1, sent: 0, results: [], fatal: errText(e) })
    } finally {
      setSending(false)
    }
  }

  const filteredPacks = packs.filter((p) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (p.name || '').toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q)
  })

  const canSchedule = !!draft.id && !dirty

  return (
    <div className="page studio-page">
      <PageHeader
        title="消息工坊"
        desc="组合 8 类企微原生消息（文本、Markdown、Markdown V2、图片、图文、文件、语音、模板卡片），保存为消息包后可手动发送到多个群、被工作流引用或一键设为定时。"
        icon={MessageSquareText}
        actions={
          <button type="button" className="btn btn-primary" onClick={startNew}>
            <Plus size={15} /> 新建消息包
          </button>
        }
      />

      {loading ? (
        <LoadingBlock text="正在读取消息包…" />
      ) : (
        <div className="studio-layout">
          {/* ------------------------------ sidebar ------------------------ */}
          <aside className="card studio-side">
            <div className="studio-side-head">
              <div className="card-title">消息包（{packs.length}）</div>
              <SearchInput value={search} onChange={setSearch} placeholder="搜索消息包…" />
            </div>
            {filteredPacks.length === 0 ? (
              <EmptyState
                compact
                icon={FilePlus2}
                title={packs.length ? '没有匹配的消息包' : '还没有消息包'}
                desc={packs.length ? '换个关键词试试。' : '点击“新建消息包”，把想发的消息类型组合起来。'}
              />
            ) : (
              <div className="studio-list">
                {filteredPacks.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className={`studio-list-item ${p.id === draft.id ? 'is-active' : ''}`}
                    onClick={() => selectPack(p.id)}
                  >
                    <div className="studio-item-top">
                      <span className="studio-item-name">{p.name}</span>
                      {p.id === draft.id && dirty && <span className="dirty-dot" title="有未保存的修改" />}
                    </div>
                    <div className="studio-item-meta">
                      <TypeDots types={p.types} />
                      <span>{p.item_count} 条{p.variable_count ? ` · ${p.variable_count} 变量` : ''}</span>
                    </div>
                    <div className="studio-item-time">更新于 {fmtTime(p.updated_at)}</div>
                  </button>
                ))}
              </div>
            )}
          </aside>

          {/* ------------------------------ editor ------------------------- */}
          <section className="card studio-main">
            {loadingDetail ? (
              <LoadingBlock text="正在读取消息包内容…" />
            ) : (
              <>
                <div className="editor-top">
                  <input
                    className="input pack-name-input"
                    value={draft.name}
                    onChange={(e) => patchDraft({ name: e.target.value })}
                    placeholder="消息包名称，例如：每日晨报"
                    maxLength={80}
                  />
                  <div className="editor-toolbar">
                    {draft.id && (dirty ? <span className="badge badge-warn">有未保存的修改</span> : <span className="badge badge-ok">已保存</span>)}
                    <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
                      {saving ? <Spinner size={14} /> : <Save size={15} />} 保存
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setScheduleOpen(true)} disabled={!canSchedule} title={canSchedule ? '' : '请先保存消息包'}>
                      <CalendarClock size={15} /> 设为定时
                    </button>
                    <button type="button" className="btn btn-ghost btn-ghost-danger" onClick={() => setRemoving(true)} disabled={!draft.id}>
                      <Trash2 size={15} /> 删除
                    </button>
                  </div>
                </div>
                <div className="editor-sub">
                  <input
                    className="input"
                    value={draft.description}
                    onChange={(e) => patchDraft({ description: e.target.value })}
                    placeholder="说明（可选）：这个包什么时候用、发到哪个群"
                    maxLength={500}
                  />
                </div>

                {!draft.id && dirty && (
                  <div className="callout callout-sm">
                    <Info size={15} />
                    <div>这是一个新消息包，尚未保存。保存后才能手动发送、设为定时或被工作流引用。</div>
                  </div>
                )}

                {/* variables ------------------------------------------------ */}
                <div className="studio-section">
                  <div className="section-head">
                    <div>
                      <div className="section-title">变量定义</div>
                      <div className="section-desc">在任意消息内容里用 <code>{'{{变量名}}'}</code> 占位。手动发送时填写；工作流里可注入 <code>{'{{ nodes.节点别名.output... }}'}</code>。</div>
                    </div>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={addVariable}>
                      <Plus size={14} /> 添加变量
                    </button>
                  </div>
                  {draft.variables.length === 0 ? (
                    <div className="muted-block">还没有变量，消息内容可以写死文本；需要动态内容时再添加。</div>
                  ) : (
                    <div className="var-list">
                      {draft.variables.map((v, idx) => (
                        <div className="var-row" key={idx}>
                          <input
                            className="input mono"
                            value={v.name}
                            onChange={(e) => patchVariable(idx, { name: e.target.value.trim() })}
                            placeholder="变量名 如 name"
                          />
                          <input
                            className="input"
                            value={v.label}
                            onChange={(e) => patchVariable(idx, { label: e.target.value })}
                            placeholder="显示名（可选）"
                          />
                          <input
                            className="input"
                            value={v.default}
                            onChange={(e) => patchVariable(idx, { default: e.target.value })}
                            placeholder="默认值"
                          />
                          <label className="var-required" title="必填">
                            <input type="checkbox" checked={v.required} onChange={(e) => patchVariable(idx, { required: e.target.checked })} />
                            必填
                          </label>
                          <button type="button" className="icon-btn icon-btn-danger" title="删除变量" onClick={() => removeVariable(idx)}>
                            <Trash2 size={15} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* items ---------------------------------------------------- */}
                <div className="studio-section">
                  <div className="section-head">
                    <div>
                      <div className="section-title">消息内容（{draft.items.length} 条，按顺序逐条发送）</div>
                      <div className="section-desc">每条消息保持企微原生类型；一条 Webhook 只能带一个 msgtype，所以组合包会依次发出多条消息。</div>
                    </div>
                  </div>

                  {draft.items.length === 0 && (
                    <EmptyState compact icon={MessageSquareText} title="还没有消息" desc="从下面选择一种类型添加第一条消息。" />
                  )}

                  <div className="msg-item-list">
                    {draft.items.map((item, idx) => {
                      const Icon = MSG_ICONS[item.type] || MessageSquareText
                      return (
                        <div className={`msg-item msg-item-${item.type}`} key={item.id}>
                          <div className="msg-item-head">
                            <span className={`msg-item-index msg-type-${item.type}`}>
                              <Icon size={15} />
                              {idx + 1}
                            </span>
                            <select className="select select-sm msg-type-select" value={item.type} onChange={(e) => changeItemType(idx, e.target.value)}>
                              {MSG_TYPES.map((t) => (
                                <option key={t.value} value={t.value}>{t.label} · {t.desc}</option>
                              ))}
                            </select>
                            <div className="msg-item-actions">
                              <button type="button" className="icon-btn" title="上移" disabled={idx === 0} onClick={() => moveItem(idx, -1)}>
                                <ArrowUp size={15} />
                              </button>
                              <button type="button" className="icon-btn" title="下移" disabled={idx === draft.items.length - 1} onClick={() => moveItem(idx, 1)}>
                                <ArrowDown size={15} />
                              </button>
                              <button type="button" className="icon-btn icon-btn-danger" title="删除这条消息" onClick={() => removeItem(idx)}>
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </div>
                          <div className="msg-item-body">
                            <MessageItemEditor item={item} onChange={(cfg) => patchItem(idx, { ...item, config: cfg })} />
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  <div className="add-item-bar">
                    <span className="add-item-label">添加消息：</span>
                    {MSG_TYPES.map((t) => {
                      const Icon = MSG_ICONS[t.value] || MessageSquareText
                      return (
                        <button type="button" key={t.value} className={`add-item-btn add-item-${t.value}`} onClick={() => addItem(t.value)} title={t.desc}>
                          <Icon size={14} /> {t.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* markdown summary ---------------------------------------- */}
                <div className="studio-section">
                  <div className="section-head">
                    <div>
                      <div className="section-title">
                        <Sparkles size={15} /> Markdown 摘要预览
                      </div>
                      <div className="section-desc">
                        仅用于预览和复制，<b>不会自动发送</b>。企微一条消息只能有一个 msgtype，无法用一段 Markdown 承载图片、文件、语音和卡片，所以真实发送仍按上面的原生消息逐条发出。
                      </div>
                    </div>
                    <CopyButton text={summary} label="复制 Markdown" className="btn btn-ghost btn-sm" />
                  </div>
                  {draft.variables.length > 0 && (
                    <div className="summary-vars">
                      <span className="field-hint">预览变量值：</span>
                      {draft.variables.map((v) => (
                        <input
                          key={v.name || Math.random()}
                          className="input input-sm"
                          value={previewValues[v.name] ?? ''}
                          onChange={(e) => setPreviewValues((m) => ({ ...m, [v.name]: e.target.value }))}
                          placeholder={`${v.label || v.name || '变量'}${v.default ? `（默认 ${v.default}）` : ''}`}
                        />
                      ))}
                    </div>
                  )}
                  <div className="summary-box">
                    {summaryLoading && <span className="summary-loading"><Spinner size={13} /> 生成中…</span>}
                    {summaryError ? (
                      <div className="form-error">{summaryError}</div>
                    ) : summary ? (
                      <pre className="summary-preview">{summary}</pre>
                    ) : (
                      <div className="muted-block">添加消息内容后会自动生成摘要。</div>
                    )}
                  </div>
                </div>

                {/* manual send --------------------------------------------- */}
                <div className="studio-section send-panel">
                  <div className="section-head">
                    <div>
                      <div className="section-title">
                        <Send size={15} /> 手动发送
                      </div>
                      <div className="section-desc">选择目标群机器人并填写变量值后立即发送；每个机器人最多 20 条/分钟，超出会自动排队等待。</div>
                    </div>
                  </div>

                  {enabledRobots.length === 0 ? (
                    <div className="callout callout-sm callout-warn">
                      <Bot size={15} />
                      <div>还没有已启用的群机器人，请先到左侧“群机器人”页面添加 Webhook。</div>
                    </div>
                  ) : (
                    <>
                      <div className="field">
                        <span className="field-label">目标群机器人</span>
                        <div className="robot-check-list">
                          {enabledRobots.map((r) => {
                            const checked = sendRobotIds.includes(r.id)
                            return (
                              <button type="button" key={r.id} className={`robot-check ${checked ? 'is-checked' : ''}`} onClick={() => toggleSendRobot(r.id)}>
                                <span className="robot-check-box">{checked ? '✓' : ''}</span>
                                <Bot size={14} />
                                <span>{r.name}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {draft.variables.length > 0 && (
                        <div className="var-value-grid">
                          {draft.variables.map((v) => (
                            <Field key={v.name || Math.random()} label={`${v.label || v.name || '变量'}${v.required ? '（必填）' : ''}`} hint={`占位符 {{${v.name || '变量名'}}}`}>
                              <input
                                className="input"
                                value={sendValues[v.name] ?? ''}
                                onChange={(e) => setSendValues((m) => ({ ...m, [v.name]: e.target.value }))}
                                placeholder={v.default ? `留空使用默认值：${v.default}` : '填写变量值'}
                              />
                            </Field>
                          ))}
                        </div>
                      )}

                      <div className="send-action-row">
                        <button type="button" className="btn btn-primary" onClick={sendNow} disabled={sending}>
                          {sending ? <Spinner size={14} /> : <Send size={15} />}
                          {sending ? '发送中…' : `发送到 ${sendRobotIds.length} 个群`}
                        </button>
                        <span className="field-hint">
                          将发送 {draft.items.length} 条 × {sendRobotIds.length || 0} 个群 = {draft.items.length * sendRobotIds.length} 条企微消息
                        </span>
                      </div>
                    </>
                  )}

                  {sendResult && (
                    <div className={`send-result ${sendResult.ok ? 'is-ok' : 'is-bad'}`}>
                      <div className="send-result-head">
                        {sendResult.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                        <b>{sendResult.ok ? '全部发送成功' : sendResult.fatal ? `发送失败：${sendResult.fatal}` : '部分消息发送失败'}</b>
                        <span>成功 {sendResult.sent ?? 0} 条 · 失败 {sendResult.failed ?? 0} 条</span>
                        {sendResult.pack_id && <span className="send-result-tip">详细请求/响应见“运行日志 → 推送记录”</span>}
                      </div>
                      {(sendResult.results || []).map((rr) => (
                        <div className="send-result-robot" key={rr.robot_id}>
                          <div className="send-result-robot-name">
                            <Bot size={14} /> {rr.robot_name}
                            <span className={`badge ${rr.ok ? 'badge-ok' : 'badge-bad'}`}>{rr.ok ? '成功' : '有失败'}</span>
                          </div>
                          <div className="send-result-items">
                            {rr.items.map((it) => (
                              <div className={`send-result-item ${it.status}`} key={it.index}>
                                <span className="send-result-idx">#{it.index + 1}</span>
                                <span className="send-result-type">{MSG_LABEL[it.type] || it.type}</span>
                                <span className="send-result-state">{it.status === 'success' ? '成功' : '失败'}</span>
                                <span className="send-result-ms">{it.duration_ms ? `${it.duration_ms} ms` : ''}</span>
                                {it.error && <span className="send-result-err">{it.error}</span>}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog
        open={removing}
        title="删除消息包"
        message={draft.id ? `确定删除「${draft.name || '未命名消息包'}」吗？如果它正被工作流引用，需要先从工作流里移除。` : ''}
        confirmText="删除"
        danger
        loading={deleting}
        onCancel={() => setRemoving(false)}
        onConfirm={doDelete}
      />

      <ScheduleModal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        pack={canSchedule ? savedPack || draft : null}
        robots={robots}
      />
    </div>
  )
}
