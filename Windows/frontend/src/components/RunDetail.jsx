import { useState } from 'react'
import { ChevronDown, ChevronRight, CircleAlert } from 'lucide-react'
import { JsonBlock, Spinner, StatusBadge } from './Ui.jsx'
import { NODE_ICONS } from './icons.jsx'
import { fmtDuration, fmtFull } from '../util.js'

function StepRow({ ev, index }) {
  const [open, setOpen] = useState(ev.status === 'failed')
  const Icon = NODE_ICONS[ev.node_type] || CircleAlert
  const hasDetail = ev.input !== undefined || ev.output !== undefined || ev.error || ev.message
  return (
    <div className={`step-row step-${ev.status}`}>
      <button type="button" className="step-head" onClick={() => hasDetail && setOpen((v) => !v)}>
        <span className="step-caret">
          {hasDetail ? open ? <ChevronDown size={14} /> : <ChevronRight size={14} /> : <span className="step-dot" />}
        </span>
        <span className="step-index">{index + 1}</span>
        <span className="step-icon" style={{ color: ev.status === 'failed' ? undefined : undefined }}>
          {ev.status === 'running' ? <Spinner size={14} /> : <Icon size={15} />}
        </span>
        <span className="step-main">
          <span className="step-name">{ev.node_name || ev.node_type || '系统'}</span>
          {ev.node_key && <code className="step-key">{ev.node_key}</code>}
        </span>
        <span className="step-duration">{ev.duration_ms !== null && ev.duration_ms !== undefined ? fmtDuration(ev.duration_ms) : ''}</span>
        <span className={`step-state step-state-${ev.status}`}>{ev.status === 'running' ? '执行中' : ev.status === 'failed' ? '失败' : ev.status === 'success' ? '成功' : ev.status === 'skipped' ? '跳过' : ev.status}</span>
      </button>
      {open && hasDetail && (
        <div className="step-body">
          {ev.error && (
            <div className="step-error">
              <span>错误</span>
              <div>{ev.error}</div>
            </div>
          )}
          {ev.message && <div className="step-message">{ev.message}</div>}
          {ev.input !== undefined && ev.input !== null && (
            <div className="step-io">
              <div className="io-label">输入</div>
              <JsonBlock data={ev.input} maxHeight={220} />
            </div>
          )}
          {ev.output !== undefined && ev.output !== null && (
            <div className="step-io">
              <div className="io-label">输出</div>
              <JsonBlock data={ev.output} maxHeight={260} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function RunSteps({ run }) {
  const events = run?.log || []
  if (!events.length) {
    return <div className="muted-block">{run?.status === 'running' ? '等待第一个节点执行…' : '暂无步骤日志'}</div>
  }
  return (
    <div className="run-steps">
      {events.map((ev, i) => (
        <StepRow key={`${ev.node_id || 'sys'}_${i}_${ev.started_at || ''}`} ev={ev} index={i} />
      ))}
    </div>
  )
}

export function RunMeta({ run }) {
  const rows = [
    ['状态', <StatusBadge key="st" status={run.status} />],
    ['触发方式', run.trigger === 'schedule' ? '定时触发' : '手动运行'],
    ['开始时间', fmtFull(run.started_at)],
    ['结束时间', fmtFull(run.finished_at)],
    ['耗时', fmtDuration(run.duration_ms)],
  ]
  return (
    <div className="run-meta">
      {rows.map(([k, v]) => (
        <div className="meta-item" key={k}>
          <span className="meta-label">{k}</span>
          <span className="meta-value">{v}</span>
        </div>
      ))}
    </div>
  )
}

export function RunDetailPanel({ run }) {
  if (!run) return null
  return (
    <div className="run-detail">
      {run.error && (
        <div className="alert alert-error">
          <CircleAlert size={16} />
          <div>{run.error}</div>
        </div>
      )}
      <RunMeta run={run} />
      <div className="section-label">执行步骤</div>
      <RunSteps run={run} />
      {run.inputs && Object.keys(run.inputs || {}).length > 0 && (
        <>
          <div className="section-label">触发输入</div>
          <JsonBlock data={run.inputs} maxHeight={180} />
        </>
      )}
      {run.status !== 'running' && run.outputs && (
        <>
          <div className="section-label">最终输出上下文</div>
          <JsonBlock data={run.outputs} maxHeight={320} />
        </>
      )}
    </div>
  )
}
