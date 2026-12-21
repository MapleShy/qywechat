import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  History,
  RefreshCw,
  ScrollText,
  Send,
  X,
} from 'lucide-react'
import { api, errText } from '../api'
import {
  Drawer,
  EmptyState,
  JsonBlock,
  LoadingBlock,
  PageHeader,
  Spinner,
  StatusBadge,
  useToast,
} from '../components/Ui.jsx'
import { RunDetailPanel } from '../components/RunDetail.jsx'
import { MSG_LABEL, SOURCE_LABEL, TRIGGER_LABEL } from '../constants'
import { fmtDuration, fmtFull, fmtTime } from '../util'

const PAGE = 50

function RunDrawer({ runId, onClose }) {
  const [run, setRun] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!runId) return undefined
    let stopped = false
    let timer = null
    setRun(null)
    setError('')
    const tick = async () => {
      if (!stopped) setLoading(true)
      try {
        const res = await api(`/runs/${runId}`)
        if (stopped) return
        setRun(res.run)
        setLoading(false)
        if (res.run.status === 'running') timer = setTimeout(tick, 1000)
      } catch (e) {
        if (stopped) return
        setError(errText(e))
        setLoading(false)
      }
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [runId])

  return (
    <Drawer
      open={!!runId}
      onClose={onClose}
      title="运行详情"
      subtitle={run ? `${run.workflow_name} · ${run.id}` : runId ? `运行 ID：${runId}` : ''}
      width={640}
      footer={<button type="button" className="btn btn-ghost" onClick={onClose}>关闭</button>}
    >
      {error ? (
        <div className="form-error">{error}</div>
      ) : !run ? (
        <LoadingBlock text="正在读取运行记录…" />
      ) : (
        <RunDetailPanel run={run} />
      )}
    </Drawer>
  )
}

function PushDrawer({ logId, onClose }) {
  const [log, setLog] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!logId) return undefined
    let cancelled = false
    setLog(null)
    setError('')
    api(`/push-logs/${logId}`)
      .then((res) => !cancelled && setLog(res.log))
      .catch((e) => !cancelled && setError(errText(e)))
    return () => {
      cancelled = true
    }
  }, [logId])

  return (
    <Drawer
      open={!!logId}
      onClose={onClose}
      title="推送详情"
      subtitle={log ? `${log.robot_name} · ${log.pack_name || '—'}` : ''}
      width={640}
      footer={<button type="button" className="btn btn-ghost" onClick={onClose}>关闭</button>}
    >
      {error ? (
        <div className="form-error">{error}</div>
      ) : !log ? (
        <LoadingBlock text="正在读取推送记录…" />
      ) : (
        <div className="push-detail">
          {log.error && <div className="alert alert-error">{log.error}</div>}
          <div className="run-meta">
            <div className="meta-item"><span className="meta-label">状态</span><span className="meta-value"><StatusBadge status={log.status} /></span></div>
            <div className="meta-item"><span className="meta-label">来源</span><span className="meta-value">{SOURCE_LABEL[log.source] || log.source}</span></div>
            <div className="meta-item"><span className="meta-label">消息类型</span><span className="meta-value">{MSG_LABEL[log.msgtype] || log.msgtype}</span></div>
            <div className="meta-item"><span className="meta-label">目标群</span><span className="meta-value">{log.robot_name}</span></div>
            <div className="meta-item"><span className="meta-label">消息包</span><span className="meta-value">{log.pack_name || '—'}</span></div>
            <div className="meta-item"><span className="meta-label">消息序号</span><span className="meta-value">第 {Number(log.item_index ?? 0) + 1} 条</span></div>
            <div className="meta-item"><span className="meta-label">时间</span><span className="meta-value">{fmtFull(log.created_at)}</span></div>
            <div className="meta-item"><span className="meta-label">耗时</span><span className="meta-value">{fmtDuration(log.duration_ms)}</span></div>
          </div>
          <div className="section-label">请求（企微 /cgi-bin/webhook/send 的 body）</div>
          <JsonBlock data={log.request} maxHeight={340} />
          <div className="section-label">响应</div>
          <JsonBlock data={log.response} maxHeight={240} />
        </div>
      )}
    </Drawer>
  )
}

export default function Logs() {
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'push' ? 'push' : 'runs'
  const workflowFilter = params.get('workflow') || ''
  const runParam = params.get('run') || ''

  const [runs, setRuns] = useState([])
  const [pushLogs, setPushLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [runStatus, setRunStatus] = useState('')
  const [pushStatus, setPushStatus] = useState('')
  const [pushSource, setPushSource] = useState('')
  const [page, setPage] = useState(0)
  const [activeRunId, setActiveRunId] = useState(runParam || null)
  const [activePushId, setActivePushId] = useState(null)

  useEffect(() => {
    if (runParam) setActiveRunId(runParam)
  }, [runParam])

  const updateParam = (patch) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }

  const loadRuns = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const qs = new URLSearchParams()
      qs.set('limit', String(PAGE))
      qs.set('offset', '0')
      if (workflowFilter) qs.set('workflow_id', workflowFilter)
      if (runStatus) qs.set('status', runStatus)
      const res = await api(`/runs?${qs.toString()}`)
      setRuns(res.runs || [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [workflowFilter, runStatus, toast])

  const loadPushes = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const qs = new URLSearchParams()
      qs.set('limit', String(PAGE))
      qs.set('offset', String(page * PAGE))
      if (pushStatus) qs.set('status', pushStatus)
      if (pushSource) qs.set('source', pushSource)
      const res = await api(`/push-logs?${qs.toString()}`)
      setPushLogs(res.logs || [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [pushStatus, pushSource, page, toast])

  const reload = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    else setRefreshing(true)
    if (tab === 'runs') await loadRuns(silent)
    else await loadPushes(silent)
    setRefreshing(false)
  }, [tab, loadRuns, loadPushes])

  useEffect(() => {
    setLoading(true)
    if (tab === 'runs') loadRuns()
    else loadPushes()
  }, [tab, loadRuns, loadPushes])

  useEffect(() => {
    setPage(0)
  }, [tab, pushStatus, pushSource])

  // auto refresh silently every 6s
  useEffect(() => {
    const tm = setInterval(() => {
      if (tab === 'runs') loadRuns(true)
      else loadPushes(true)
    }, 6000)
    return () => clearInterval(tm)
  }, [tab, loadRuns, loadPushes])

  const closeRunDrawer = () => {
    setActiveRunId(null)
    if (runParam) updateParam({ run: null })
  }

  const failedCount = useMemo(() => runs.filter((r) => r.status === 'failed').length, [runs])

  return (
    <div className="page">
      <PageHeader
        title="运行日志"
        desc="工作流每次执行的节点轨迹与消息推送明细。日志保留 7 天，包含变量渲染后的请求内容；密钥与敏感头会自动脱敏。"
        icon={ScrollText}
        actions={
          <button type="button" className="btn btn-ghost" onClick={() => reload(false)} disabled={loading}>
            {refreshing ? <Spinner size={14} /> : <RefreshCw size={15} />} 刷新
          </button>
        }
      />

      <div className="tabs">
        <button type="button" className={`tab ${tab === 'runs' ? 'is-active' : ''}`} onClick={() => updateParam({ tab: null })}>
          <History size={15} /> 工作流运行
        </button>
        <button type="button" className={`tab ${tab === 'push' ? 'is-active' : ''}`} onClick={() => updateParam({ tab: 'push' })}>
          <Send size={15} /> 消息推送记录
        </button>
      </div>

      {tab === 'runs' ? (
        <div className="card logs-card">
          <div className="logs-toolbar">
            <div className="logs-filters">
              <label className="filter-item">
                <span>状态</span>
                <select className="select select-sm" value={runStatus} onChange={(e) => setRunStatus(e.target.value)}>
                  <option value="">全部</option>
                  <option value="success">成功</option>
                  <option value="failed">失败</option>
                  <option value="running">运行中</option>
                  <option value="skipped">已跳过</option>
                </select>
              </label>
              {workflowFilter && (
                <span className="filter-chip">
                  仅当前工作流
                  <button type="button" className="icon-btn" title="清除工作流筛选" onClick={() => updateParam({ workflow: null })}>
                    <X size={13} />
                  </button>
                </span>
              )}
              <span className="toolbar-count">最近 {runs.length} 条{failedCount ? ` · 失败 ${failedCount} 条` : ''}</span>
            </div>
          </div>
          {loading ? (
            <LoadingBlock text="正在读取运行记录…" />
          ) : runs.length === 0 ? (
            <EmptyState compact icon={History} title="还没有运行记录" desc="手动运行工作流或等待定时触发后，执行轨迹会出现在这里。" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>状态</th>
                    <th>工作流</th>
                    <th>触发</th>
                    <th>开始时间</th>
                    <th>耗时</th>
                    <th>错误</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="clickable-row" onClick={() => setActiveRunId(r.id)}>
                      <td><StatusBadge status={r.status} /></td>
                      <td className="cell-strong">{r.workflow_name}</td>
                      <td>{TRIGGER_LABEL[r.trigger] || r.trigger}</td>
                      <td className="cell-mono">{fmtTime(r.started_at, true)}</td>
                      <td className="cell-mono">{fmtDuration(r.duration_ms)}</td>
                      <td className="cell-error" title={r.error || ''}>{r.error || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="card logs-card">
          <div className="logs-toolbar">
            <div className="logs-filters">
              <label className="filter-item">
                <span>状态</span>
                <select className="select select-sm" value={pushStatus} onChange={(e) => { setPushStatus(e.target.value); setPage(0) }}>
                  <option value="">全部</option>
                  <option value="success">成功</option>
                  <option value="failed">失败</option>
                </select>
              </label>
              <label className="filter-item">
                <span>来源</span>
                <select className="select select-sm" value={pushSource} onChange={(e) => { setPushSource(e.target.value); setPage(0) }}>
                  <option value="">全部</option>
                  <option value="manual">手动发送</option>
                  <option value="instant">即时消息</option>
                  <option value="workflow">工作流</option>
                  <option value="test">通道测试</option>
                </select>
              </label>
              <span className="toolbar-count">第 {page + 1} 页</span>
            </div>
            <div className="logs-pager">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}>上一页</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPage((p) => p + 1)} disabled={pushLogs.length < PAGE}>下一页</button>
            </div>
          </div>
          {loading ? (
            <LoadingBlock text="正在读取推送记录…" />
          ) : pushLogs.length === 0 ? (
            <EmptyState compact icon={Send} title="还没有推送记录" desc="到消息工坊手动发送一条消息，或在群机器人页面点“发送测试”。" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>状态</th>
                    <th>来源</th>
                    <th>目标群</th>
                    <th>消息包</th>
                    <th>类型</th>
                    <th>序号</th>
                    <th>耗时</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {pushLogs.map((p) => (
                    <tr key={p.id} className="clickable-row" onClick={() => setActivePushId(p.id)}>
                      <td><StatusBadge status={p.status} /></td>
                      <td>{SOURCE_LABEL[p.source] || p.source}</td>
                      <td className="cell-strong">{p.robot_name}</td>
                      <td>{p.pack_name || '—'}</td>
                      <td>{MSG_LABEL[p.msgtype] || p.msgtype}</td>
                      <td className="cell-mono">#{Number(p.item_index ?? 0) + 1}</td>
                      <td className="cell-mono">{fmtDuration(p.duration_ms)}</td>
                      <td className="cell-mono">{fmtTime(p.created_at, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <RunDrawer runId={activeRunId} onClose={closeRunDrawer} />
      <PushDrawer logId={activePushId} onClose={() => setActivePushId(null)} />

      <div className="callout callout-sm logs-foot-note">
        <ScrollText size={15} />
        <div>服务每小时会自动清理 7 天前的运行记录与推送记录；也可以在“系统设置 → 维护”里手动清理。</div>
      </div>
    </div>
  )
}
