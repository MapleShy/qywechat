import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CalendarClock,
  Clock3,
  Copy,
  Download,
  GitBranch,
  History,
  Pencil,
  Play,
  Plus,
  Power,
  Trash2,
  Upload,
  Workflow as WorkflowIcon,
} from 'lucide-react'
import { api, errText } from '../api'
import {
  ConfirmDialog,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  Spinner,
  StatusBadge,
  Toggle,
  useToast,
} from '../components/Ui.jsx'
import { fmtDuration, fmtTime, prettyCron, timeAgo } from '../util'

function RunModal({ open, onClose, workflowId, onStarted }) {
  const toast = useToast()
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(false)
  const [values, setValues] = useState({})
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)

  useEffect(() => {
    if (!open || !workflowId) return
    let cancelled = false
    setDetail(null)
    setValues({})
    setError('')
    setLoading(true)
    api(`/workflows/${workflowId}`)
      .then((res) => {
        if (cancelled) return
        const wf = res.workflow
        setDetail(wf)
        const trigger = (wf.definition?.nodes || []).find((n) => n.type === 'trigger')
        const init = {}
        for (const inp of trigger?.config?.inputs || []) {
          if (inp.key) init[inp.key] = inp.default ?? ''
        }
        setValues(init)
      })
      .catch((e) => !cancelled && setError(errText(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [open, workflowId])

  const trigger = useMemo(() => (detail?.definition?.nodes || []).find((n) => n.type === 'trigger'), [detail])
  const inputs = trigger?.config?.inputs || []

  const submit = async () => {
    setError('')
    const missing = inputs.filter((inp) => inp.required && !String(values[inp.key] ?? '').trim())
    if (missing.length) {
      setError(`请填写必填输入：${missing.map((m) => m.label || m.key).join('、')}`)
      return
    }
    setRunning(true)
    try {
      const res = await api(`/workflows/${workflowId}/run`, { method: 'POST', body: { inputs: values } })
      toast('已开始运行，可在编辑器或运行日志里查看进度')
      onStarted?.(res.run_id)
      onClose?.()
    } catch (e) {
      setError(errText(e))
    } finally {
      setRunning(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={running ? undefined : onClose}
      title={detail ? `手动运行 · ${detail.name}` : '手动运行'}
      subtitle="手动运行会真实推送消息并写入运行与推送日志。"
      width={520}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={running}>取消</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={running || loading || !detail}>
            {running ? <Spinner size={14} /> : <Play size={15} />} 开始运行
          </button>
        </>
      }
    >
      {loading ? (
        <LoadingBlock text="正在读取触发器输入…" />
      ) : !detail ? (
        <div className="form-error">{error || '读取失败'}</div>
      ) : (
        <div className="form-stack">
          {inputs.length === 0 ? (
            <div className="callout callout-sm">
              <Clock3 size={15} />
              <div>这个工作流的触发器没有定义输入变量，直接开始运行即可。运行中可在画布顶部查看进度。</div>
            </div>
          ) : (
            inputs.map((inp) => (
              <Field key={inp.key} label={`${inp.label || inp.key}${inp.required ? '（必填）' : ''}`} hint={`在流程里用 {{ trigger.${inp.key} }} 或 {{ inputs.${inp.key} }} 引用`}>
                <input
                  className="input"
                  value={values[inp.key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [inp.key]: e.target.value }))}
                  placeholder={inp.default ? `默认：${inp.default}` : '填写本次运行的输入值'}
                  autoFocus
                />
              </Field>
            ))
          )}
          {error && <div className="form-error">{error}</div>}
        </div>
      )}
    </Modal>
  )
}

export default function Workflows() {
  const navigate = useNavigate()
  const toast = useToast()
  const [workflows, setWorkflows] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [runTarget, setRunTarget] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importError, setImportError] = useState('')
  const [importing, setImporting] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await api('/workflows')
      setWorkflows(res.workflows || [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
    const tm = setInterval(() => load(true), 20000)
    return () => clearInterval(tm)
  }, [load])

  const createNew = async () => {
    setCreating(true)
    try {
      const res = await api('/workflows', { method: 'POST', body: { name: '未命名工作流' } })
      navigate(`/workflows/${res.workflow.id}`)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setCreating(false)
    }
  }

  const duplicate = async (wf) => {
    setBusyId(wf.id)
    try {
      const detail = await api(`/workflows/${wf.id}`)
      const res = await api('/workflows', {
        method: 'POST',
        body: { name: `${wf.name} 副本`, description: wf.description, definition: detail.workflow.definition },
      })
      toast('已复制为新的工作流')
      await load(true)
      navigate(`/workflows/${res.workflow.id}`)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusyId('')
    }
  }

  const exportWorkflow = async (wf) => {
    try {
      const res = await api(`/workflows/${wf.id}/export`)
      const blob = new Blob([`${JSON.stringify(res, null, 2)}\n`], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const base = String(wf.name || 'workflow').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 80) || 'workflow'
      a.href = url
      a.download = `${base}.qywechat-workflow.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast(`已导出「${wf.name}」`)
    } catch (e) {
      toast(errText(e), 'error', '导出失败')
    }
  }

  const openImport = () => {
    setImportText('')
    setImportError('')
    setImportOpen(true)
  }

  const readImportFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      setImportError('文件超过 2MB，请确认选择的是工作流导出文件。')
      return
    }
    try {
      setImportText(await file.text())
      setImportError('')
    } catch {
      setImportError('读取文件失败')
    }
  }

  const submitImport = async () => {
    setImportError('')
    let parsed
    try {
      parsed = JSON.parse(importText.trim())
    } catch (e) {
      setImportError(`JSON 解析失败：${e.message}`)
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setImportError('导入内容必须是 JSON 对象')
      return
    }
    setImporting(true)
    try {
      const res = await api('/workflows/import', { method: 'POST', body: parsed })
      setImportOpen(false)
      await load(true)
      toast(`已导入工作流「${res.workflow.name}」`)
      navigate(`/workflows/${res.workflow.id}`)
    } catch (e) {
      setImportError(errText(e))
    } finally {
      setImporting(false)
    }
  }

  const toggleEnabled = async (wf) => {
    setBusyId(wf.id)
    try {
      await api(`/workflows/${wf.id}`, { method: 'PATCH', body: { enabled: !wf.enabled } })
      toast(!wf.enabled ? `已启用「${wf.name}」` : `已停用「${wf.name}」`)
      await load(true)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusyId('')
    }
  }

  const doDelete = async () => {
    if (!removing) return
    setDeleting(true)
    try {
      await api(`/workflows/${removing.id}`, { method: 'DELETE' })
      toast('工作流已删除')
      setRemoving(null)
      await load(true)
    } catch (e) {
      toast(errText(e), 'error', '无法删除')
      setRemoving(null)
    } finally {
      setDeleting(false)
    }
  }

  const filtered = workflows.filter((w) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (w.name || '').toLowerCase().includes(q) || (w.description || '').toLowerCase().includes(q)
  })

  return (
    <div className="page">
      <PageHeader
        title="工作流"
        desc="用画布自由编排：触发器（手动 / 定时）→ 调用第三方接口 → 条件判断 / 多分支 / 循环 → 变量与模板拼接 → 推送到群机器人。"
        icon={WorkflowIcon}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={openImport}>
              <Upload size={15} /> 导入工作流
            </button>
            <button type="button" className="btn btn-primary" onClick={createNew} disabled={creating}>
              {creating ? <Spinner size={14} /> : <Plus size={15} />} 新建工作流
            </button>
          </>
        }
      />

      {!loading && workflows.length > 0 && (
        <div className="toolbar">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索工作流名称或说明…" />
          <span className="toolbar-count">共 {workflows.length} 个，启用 {workflows.filter((w) => w.enabled).length} 个</span>
        </div>
      )}

      {loading ? (
        <LoadingBlock text="正在读取工作流…" />
      ) : workflows.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={WorkflowIcon}
            title="还没有工作流"
            desc="新建一个工作流，从触发器开始拖入 HTTP、脚本、条件、循环、发送消息等节点。也可以到“消息工坊”把消息包一键设为定时。"
            action={<button type="button" className="btn btn-primary" onClick={createNew} disabled={creating}><Plus size={15} /> 新建第一个工作流</button>}
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <EmptyState compact icon={WorkflowIcon} title="没有匹配的工作流" desc="换个关键词试试。" />
        </div>
      ) : (
        <div className="wf-grid">
          {filtered.map((wf) => {
            const sched = wf.schedule || {}
            const last = wf.last_run
            return (
              <div className={`card wf-card ${wf.enabled ? '' : 'is-disabled'}`} key={wf.id}>
                <div className="wf-head">
                  <button type="button" className="wf-name-btn" onClick={() => navigate(`/workflows/${wf.id}`)}>
                    <span className="wf-name">{wf.name}</span>
                    <span className="wf-state">
                      <span className={`dot ${wf.enabled ? 'dot-on' : 'dot-off'}`} />
                      {wf.enabled ? '已启用' : '已停用'}
                      {wf.running && <span className="wf-running"><Spinner size={12} /> 运行中</span>}
                    </span>
                  </button>
                  <Toggle checked={wf.enabled} onChange={() => toggleEnabled(wf)} disabled={busyId === wf.id} />
                </div>
                {wf.description ? (
                  <div className="wf-desc">{wf.description}</div>
                ) : (
                  <div className="wf-desc wf-desc-empty">没有填写说明</div>
                )}
                <div className="wf-meta">
                  <span className="wf-meta-item"><GitBranch size={13} /> {wf.node_count} 节点 · {wf.edge_count} 连线</span>
                  {sched.enabled ? (
                    <span className="wf-meta-item wf-meta-sched">
                      <CalendarClock size={13} /> {prettyCron(sched.cron)} · {sched.timezone}
                    </span>
                  ) : (
                    <span className="wf-meta-item"><Clock3 size={13} /> 手动运行</span>
                  )}
                </div>
                {sched.enabled && (
                  <div className="wf-next">
                    <span>下次执行</span>
                    <b>{sched.next_run_at ? `${fmtTime(sched.next_run_at, true)}（${timeAgo(sched.next_run_at)}）` : '—'}</b>
                  </div>
                )}
                {last && (
                  <div className="wf-last">
                    <span className="wf-last-label">上次运行</span>
                    <StatusBadge status={last.status} />
                    <span className="wf-last-meta">{fmtTime(last.started_at)} · {fmtDuration(last.duration_ms)}</span>
                    {last.error && <span className="wf-last-err" title={last.error}>{last.error}</span>}
                  </div>
                )}
                <div className="wf-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setRunTarget(wf.id)} disabled={wf.running}>
                    <Play size={14} /> 运行
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/workflows/${wf.id}`)}>
                    <Pencil size={14} /> 编辑
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/logs?workflow=${wf.id}`)}>
                    <History size={14} /> 日志
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => duplicate(wf)} disabled={busyId === wf.id} title="复制工作流">
                    <Copy size={14} /> 复制
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => exportWorkflow(wf)} title="导出工作流 JSON">
                    <Download size={14} /> 导出
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm btn-ghost-danger wf-delete" onClick={() => setRemoving(wf)} title="删除工作流">
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <RunModal open={!!runTarget} workflowId={runTarget} onClose={() => setRunTarget(null)} onStarted={() => load(true)} />

      <ConfirmDialog
        open={!!removing}
        title="删除工作流"
        message={removing ? `确定删除「${removing.name}」吗？它的运行历史会保留在日志里，但不再能打开。` : ''}
        confirmText="删除"
        danger
        loading={deleting}
        onCancel={() => setRemoving(null)}
        onConfirm={doDelete}
      />

      <Modal
        open={importOpen}
        onClose={importing ? undefined : () => setImportOpen(false)}
        title="导入工作流"
        subtitle="选择工作流导出的 .qywechat-workflow.json，或直接粘贴其中的 JSON。"
        width={700}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setImportOpen(false)} disabled={importing}>取消</button>
            <button type="button" className="btn btn-primary" onClick={submitImport} disabled={importing || !importText.trim()}>
              {importing ? <Spinner size={14} /> : <Upload size={15} />} 导入
            </button>
          </>
        }
      >
        <div className="form-stack">
          <Field label="选择 JSON 文件">
            <input className="input" type="file" accept=".json,application/json" onChange={readImportFile} disabled={importing} />
          </Field>
          <Field label="或粘贴 JSON" hint="支持粘贴导出文件的完整内容">
            <textarea
              className="input code-area"
              rows={14}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'{\n  "format": "qywechat-workflow",\n  "workflow": { ... }\n}'}
              disabled={importing}
            />
          </Field>
          <div className="muted-block">
            导入会创建一个新的工作流，并保留导出文件中的名称、说明、启用状态和定时设置。脚本节点引用的是原环境的脚本 ID；请确认目标环境已有对应脚本、机器人，以及同名密钥。
          </div>
          {importError && <div className="form-error">{importError}</div>}
        </div>
      </Modal>
    </div>
  )
}
