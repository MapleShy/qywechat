import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Bot,
  CheckCircle2,
  Eraser,
  Info,
  MessageSquareText,
  RefreshCw,
  Send,
  XCircle,
  Zap,
} from 'lucide-react'
import { api, errText } from '../api'
import { LoadingBlock, PageHeader, Spinner, useToast } from '../components/Ui.jsx'
import { MSG_ICONS } from '../components/icons.jsx'
import MessageItemEditor from '../components/MessageItemEditor.jsx'
import { MSG_LABEL, MSG_TYPES } from '../constants'

function defaultConfigFor(type) {
  if (type === 'text') return { content: '', mentioned_list: [], mentioned_mobile_list: [] }
  if (type === 'markdown' || type === 'markdown_v2') return { content: '' }
  if (type === 'image' || type === 'file' || type === 'voice') return { media_ref: '', media_name: '' }
  if (type === 'news') return { articles: [{ title: '', description: '', url: '', picurl: '' }] }
  if (type === 'template_card') return { card_json: '' }
  return {}
}

function resultTotal(result) {
  return (result.results || []).length
}

export default function Instant() {
  const toast = useToast()
  const [robots, setRobots] = useState([])
  const [loading, setLoading] = useState(true)
  const [type, setType] = useState('text')
  const [drafts, setDrafts] = useState({})
  const [robotIds, setRobotIds] = useState([])
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState(null)

  const enabledRobots = useMemo(() => robots.filter((r) => r.enabled), [robots])
  const currentType = MSG_TYPES.find((t) => t.value === type) || MSG_TYPES[0]
  const config = drafts[type] ?? defaultConfigFor(type)

  const loadRobots = useCallback(async () => {
    try {
      const res = await api('/robots')
      const list = res.robots || []
      setRobots(list)
      setRobotIds((ids) => {
        const valid = ids.filter((id) => list.some((r) => r.id === id && r.enabled))
        if (valid.length) return valid
        const enabled = list.filter((r) => r.enabled)
        // 只有一个可用机器人时默认勾选，减少一步操作
        return enabled.length === 1 ? [enabled[0].id] : []
      })
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    loadRobots()
  }, [loadRobots])

  const setConfig = (cfg) => {
    setDrafts((d) => ({ ...d, [type]: cfg }))
  }

  const clearContent = () => {
    setDrafts((d) => ({ ...d, [type]: defaultConfigFor(type) }))
    setResult(null)
  }

  const toggleRobot = (id) => {
    setRobotIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }

  const send = async () => {
    if (!robotIds.length) {
      toast('请至少选择一个目标群机器人', 'error')
      return
    }
    setSending(true)
    setResult(null)
    try {
      const res = await api('/instant/send', {
        method: 'POST',
        body: { type, config, robot_ids: robotIds },
      })
      const r = res.result
      setResult(r)
      if (r.ok) toast(`已发送到 ${r.sent} 个群`, 'success')
      else toast(`成功 ${r.sent} 个群，失败 ${r.failed} 个群`, 'error', '部分群发送失败')
    } catch (e) {
      const msg = errText(e)
      setResult({ ok: false, sent: 0, failed: 0, results: [], fatal: msg })
      toast(msg, 'error', '发送失败')
    } finally {
      setSending(false)
    }
  }

  const TypeIcon = MSG_ICONS[type] || MessageSquareText

  return (
    <div className="page instant-page">
      <PageHeader
        title="即时消息"
        desc="不保存草稿：挑一种消息类型，编辑好内容，勾选目标群直接发送。内容只存在当前页面，刷新或关闭即清空；发送记录会进入“运行日志 → 推送记录”。"
        icon={Zap}
        actions={
          <button type="button" className="btn btn-ghost" onClick={clearContent} disabled={sending}>
            <Eraser size={15} /> 清空当前内容
          </button>
        }
      />

      <div className="callout">
        <Info size={17} />
        <div>
          <b>即时消息与消息工坊的区别：</b>这里不需要新建/保存消息包，填完就能发，一次发一条；内容按字面发送，
          <code>{'{{ }}'}</code> 不会被当作变量。需要保存组合、用变量或定时发送，请去 <Link to="/studio">消息工坊</Link>。
        </div>
      </div>

      <div className="instant-type-bar" role="tablist" aria-label="消息类型">
        {MSG_TYPES.map((t) => {
          const Icon = MSG_ICONS[t.value] || MessageSquareText
          return (
            <button
              type="button"
              key={t.value}
              role="tab"
              aria-selected={type === t.value}
              className={`instant-type-btn instant-type-${t.value} ${type === t.value ? 'is-active' : ''}`}
              onClick={() => setType(t.value)}
              title={t.desc}
            >
              <Icon size={15} />
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {loading ? (
        <LoadingBlock text="正在读取群机器人…" />
      ) : (
        <div className="instant-layout">
          <section className="card instant-editor-card">
            <div className="section-head">
              <div>
                <div className="section-title">
                  <TypeIcon size={16} /> {currentType.label} · 消息内容
                </div>
                <div className="section-desc">{currentType.desc}</div>
              </div>
            </div>
            <div className="msg-item-body instant-editor-body">
              <MessageItemEditor
                item={{ id: `instant-${type}`, type, config }}
                onChange={(cfg) => setConfig(cfg)}
              />
            </div>
          </section>

          <aside className="card instant-send-card">
            <div className="instant-send-head">
              <div className="section-title">
                <Send size={15} /> 发送到群
              </div>
              <button type="button" className="icon-btn" title="刷新机器人列表" onClick={loadRobots} disabled={loading}>
                <RefreshCw size={14} />
              </button>
            </div>
            <div className="section-desc">可多选，按勾选顺序逐个群发送同一条消息；每个机器人限 20 条/分钟，超出会自动排队等待。</div>

            {enabledRobots.length === 0 ? (
              <div className="callout callout-sm callout-warn">
                <Bot size={15} />
                <div>
                  还没有已启用的群机器人，请先到 <Link to="/robots">群机器人</Link> 页面添加 Webhook 并启用。
                </div>
              </div>
            ) : (
              <div className="robot-check-list instant-robots">
                {enabledRobots.map((r) => {
                  const checked = robotIds.includes(r.id)
                  return (
                    <button
                      type="button"
                      key={r.id}
                      className={`robot-check ${checked ? 'is-checked' : ''}`}
                      onClick={() => toggleRobot(r.id)}
                      disabled={sending}
                    >
                      <span className="robot-check-box">{checked ? '✓' : ''}</span>
                      <Bot size={14} />
                      <span>{r.name}</span>
                    </button>
                  )
                })}
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary instant-send-btn"
              onClick={send}
              disabled={sending || !enabledRobots.length}
            >
              {sending ? <Spinner size={15} /> : <Send size={15} />}
              {sending ? '发送中…' : `发送到 ${robotIds.length || 0} 个群`}
            </button>
            <div className="field-hint instant-send-hint">
              将发送 1 条「{MSG_LABEL[type] || type}」消息到 {robotIds.length || 0} 个群
            </div>

            {result && (
              <div className={`send-result ${result.ok ? 'is-ok' : 'is-bad'} instant-result`}>
                <div className="send-result-head">
                  {result.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                  <b>
                    {result.fatal
                      ? '发送失败'
                      : result.ok
                        ? '发送成功'
                        : '部分群发送失败'}
                  </b>
                  {!result.fatal && <span>成功 {result.sent ?? 0} 个群 · 失败 {result.failed ?? 0} 个群</span>}
                </div>
                {result.fatal && <div className="form-error">{result.fatal}</div>}
                {(result.results || []).map((rr) => (
                  <div className="send-result-robot" key={rr.robot_id}>
                    <div className="send-result-robot-name">
                      <Bot size={14} /> {rr.robot_name}
                      <span className={`badge ${rr.ok ? 'badge-ok' : 'badge-bad'}`}>{rr.ok ? '成功' : '失败'}</span>
                      {rr.duration_ms > 0 && <span className="send-result-ms">{rr.duration_ms} ms</span>}
                    </div>
                    {rr.error && <div className="send-result-err">{rr.error}</div>}
                  </div>
                ))}
                {resultTotal(result) > 0 && (
                  <div className="send-result-tip instant-result-tip">详细请求/响应见“运行日志 → 推送记录”（来源：即时消息）</div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}
