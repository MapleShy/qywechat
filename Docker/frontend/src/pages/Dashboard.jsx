import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock3,
  Gauge,
  MessageSquareText,
  Plus,
  RefreshCw,
  Send,
  Workflow,
} from 'lucide-react'
import { api, errText } from '../api'
import { EmptyState, LoadingBlock, PageHeader, Spinner, StatusBadge, useToast } from '../components/Ui.jsx'
import { SOURCE_LABEL, MSG_LABEL, TRIGGER_LABEL } from '../constants'
import { fmtDuration, fmtTime, prettyCron, timeAgo } from '../util'

export default function Dashboard() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const navigate = useNavigate()
  const toast = useToast()

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      setData(await api('/dashboard'))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
    const tm = setInterval(() => load(true), 30000)
    return () => clearInterval(tm)
  }, [load])

  const newWorkflow = async () => {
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

  if (loading && !data) {
    return (
      <div>
        <PageHeader title="总览" desc="企微推送、工作流与定时任务的运行概况" />
        <LoadingBlock text="正在读取运行概况…" />
      </div>
    )
  }
  if (!data) {
    return (
      <div>
        <PageHeader title="总览" desc="企微推送、工作流与定时任务的运行概况" />
        <EmptyState icon={Gauge} title="概况加载失败" desc="请检查后端服务是否正常运行。" action={<button className="btn btn-primary" onClick={() => load()}>重试</button>} />
      </div>
    )
  }

  const { counts, today, upcoming, recent_runs, recent_pushes } = data
  const isEmpty = !counts.robots && !counts.packs && !counts.workflows
  const hour = new Date().getHours()
  const greeting = hour < 6 ? '夜深了' : hour < 12 ? '上午好' : hour < 18 ? '下午好' : '晚上好'

  const stats = [
    { label: '群机器人', value: counts.robots, sub: `${counts.robots_enabled} 个已启用`, icon: Bot, tone: 'blue', to: '/robots' },
    { label: '消息包', value: counts.packs, sub: '消息工坊里保存的组合', icon: MessageSquareText, tone: 'violet', to: '/studio' },
    { label: '工作流', value: counts.workflows, sub: `${counts.workflows_enabled} 个已启用`, icon: Workflow, tone: 'cyan', to: '/workflows' },
    { label: '已启用定时', value: counts.schedules, sub: '等待下一次触发', icon: Clock3, tone: 'amber', to: '/workflows' },
    { label: '今日推送', value: today.total, sub: `${today.success} 条成功 · ${today.failed} 条失败`, icon: Send, tone: 'green', to: '/logs' },
    { label: '今日成功率', value: today.success_rate === null ? '—' : `${today.success_rate}%`, sub: today.total ? '按消息条数统计' : '今天还没有推送', icon: CheckCircle2, tone: 'teal', to: '/logs' },
  ]

  return (
    <div className="page">
      <PageHeader
        title={`${greeting}，今天也在按时提醒`}
        desc="消息工坊、工作流、接口和脚本都在这里汇总；错过的定时不会补跑，日志保留 7 天。"
        actions={
          <>
            <button className="btn btn-ghost" onClick={() => load()} disabled={loading}>
              {loading ? <Spinner size={14} /> : <RefreshCw size={15} />}
              刷新
            </button>
            <button className="btn btn-ghost" onClick={() => navigate('/studio')}>
              <MessageSquareText size={15} /> 手动发消息
            </button>
            <button className="btn btn-primary" onClick={newWorkflow} disabled={creating}>
              {creating ? <Spinner size={14} /> : <Plus size={15} />}
              新建工作流
            </button>
          </>
        }
      />

      {isEmpty && (
        <div className="onboard-card">
          <div className="onboard-head">
            <div>
              <div className="onboard-title">四步跑通第一条推送</div>
              <div className="onboard-sub">当前还没有机器人、消息包或工作流，按下面的顺序最快。</div>
            </div>
          </div>
          <div className="onboard-steps">
            <button className="onboard-step" onClick={() => navigate('/robots')}>
              <span className="step-no">01</span>
              <b>添加群机器人</b>
              <span>在企微群聊「消息推送」里复制 Webhook，回来测试连通。</span>
              <span className="onboard-link">去添加 <ArrowRight size={13} /></span>
            </button>
            <button className="onboard-step" onClick={() => navigate('/studio')}>
              <span className="step-no">02</span>
              <b>在消息工坊做消息包</b>
              <span>选择文本、Markdown、图片、文件、卡片等类型，可组合、可预览。</span>
              <span className="onboard-link">去创建 <ArrowRight size={13} /></span>
            </button>
            <button className="onboard-step" onClick={() => navigate('/workflows')}>
              <span className="step-no">03</span>
              <b>拖动节点搭工作流</b>
              <span>触发器 → HTTP / 脚本 / 条件 / 循环 → 发送消息。</span>
              <span className="onboard-link">去搭建 <ArrowRight size={13} /></span>
            </button>
            <button className="onboard-step" onClick={() => navigate('/studio')}>
              <span className="step-no">04</span>
              <b>手动测试或设为定时</b>
              <span>通过后保存启用，定时触发会自动按 Cron 运行并记录日志。</span>
              <span className="onboard-link">去设置 <ArrowRight size={13} /></span>
            </button>
          </div>
        </div>
      )}

      <div className="stats-grid">
        {stats.map((s) => (
          <button className={`stat-card stat-${s.tone}`} key={s.label} onClick={() => navigate(s.to)}>
            <div className="stat-top">
              <span className="stat-label">{s.label}</span>
              <span className="stat-icon">
                <s.icon size={18} />
              </span>
            </div>
            <div className="stat-value">{s.value}</div>
            <div className="stat-sub">{s.sub}</div>
          </button>
        ))}
      </div>

      <div className="dash-grid">
        <div className="card dash-runs">
          <div className="card-head">
            <div className="card-title">最近运行</div>
            <button className="link-btn" onClick={() => navigate('/logs')}>
              查看全部 <ArrowRight size={13} />
            </button>
          </div>
          {recent_runs.length === 0 ? (
            <EmptyState compact icon={Workflow} title="还没有运行记录" desc="新建一条工作流并手动运行，执行轨迹会出现在这里。" />
          ) : (
            <div className="list-rows">
              {recent_runs.map((r) => (
                <button key={r.id} className="list-row" onClick={() => navigate(`/logs?run=${r.id}`)}>
                  <span className="row-dot-wrap">
                    <StatusBadge status={r.status} />
                  </span>
                  <span className="row-main">
                    <span className="row-title">{r.workflow_name}</span>
                    <span className="row-sub">
                      {TRIGGER_LABEL[r.trigger] || r.trigger} · {fmtTime(r.started_at)} · {fmtDuration(r.duration_ms)}
                    </span>
                  </span>
                  <span className="row-tail">{r.error ? <span className="row-error">{r.error}</span> : <ArrowRight size={14} />}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="dash-side">
          <div className="card">
            <div className="card-head">
              <div className="card-title">即将执行</div>
              <span className="card-hint">Asia/Shanghai</span>
            </div>
            {upcoming.length === 0 ? (
              <EmptyState compact icon={Clock3} title="没有等待中的定时任务" desc="在触发器节点里开启定时并保存后，会在这里显示下一次执行时间。" />
            ) : (
              <div className="upcoming-list">
                {upcoming.map((s) => (
                  <button key={`${s.workflow_id}_${s.next_run_at}`} className="upcoming-row" onClick={() => navigate(`/workflows/${s.workflow_id}`)}>
                    <span className="upcoming-time">
                      <b>{fmtTime(s.next_run_at)}</b>
                      <i>{timeAgo(s.next_run_at)}</i>
                    </span>
                    <span className="upcoming-main">
                      <span className="row-title">{s.workflow_name}</span>
                      <span className="row-sub">{prettyCron(s.cron)} · {s.timezone}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <div className="card-title">最近推送</div>
              <button className="link-btn" onClick={() => navigate('/logs?tab=push')}>
                推送记录 <ArrowRight size={13} />
              </button>
            </div>
            {recent_pushes.length === 0 ? (
              <EmptyState compact icon={Send} title="还没有推送记录" desc="测试机器人或在消息工坊手动发送后会记录在这里。" />
            ) : (
              <div className="push-mini-list">
                {recent_pushes.map((p) => (
                  <div className="push-mini" key={p.id}>
                    <span className={`push-dot ${p.status === 'success' ? 'ok' : 'fail'}`} />
                    <div className="push-mini-main">
                      <div className="push-mini-title">
                        {p.pack_name || '通道测试'}
                        <span className="push-mini-type">{MSG_LABEL[p.msgtype] || p.msgtype}</span>
                      </div>
                      <div className="row-sub">
                        {SOURCE_LABEL[p.source] || p.source} · {p.robot_name} · {timeAgo(p.created_at)}
                      </div>
                    </div>
                    <span className={`push-state ${p.status === 'success' ? 'ok' : 'fail'}`}>{p.status === 'success' ? '成功' : '失败'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
