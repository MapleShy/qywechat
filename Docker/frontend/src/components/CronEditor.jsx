import { useEffect, useMemo, useState } from 'react'
import { Clock3, CalendarDays } from 'lucide-react'
import { api, errText } from '../api'
import { Field } from './Ui.jsx'
import { TIMEZONES, WEEKDAYS } from '../constants'
import { fmtTime } from '../util'

const DEFAULT_PARAMS = { every: 10, minute: 0, hour: 9, days: [1], day: 1, cron: '0 9 * * *' }

export const DEFAULT_CRON_VALUE = {
  mode: 'daily',
  params: { ...DEFAULT_PARAMS },
  cron: '0 9 * * *',
  timezone: 'Asia/Shanghai',
}

function clampInt(v, min, max, fallback) {
  const n = Number.parseInt(v, 10)
  if (Number.isNaN(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function buildCron(mode, params = {}) {
  const p = { ...DEFAULT_PARAMS, ...params }
  const m = clampInt(p.minute, 0, 59, 0)
  const h = clampInt(p.hour, 0, 23, 9)
  if (mode === 'minutes') {
    const every = clampInt(p.every, 1, 59, 10)
    return every === 1 ? '* * * * *' : `*/${every} * * * *`
  }
  if (mode === 'hourly') return `${m} * * * *`
  if (mode === 'daily') return `${m} ${h} * * *`
  if (mode === 'weekly') {
    const days = Array.isArray(p.days) && p.days.length ? p.days : [1]
    return `${m} ${h} * * ${[...new Set(days)].sort((a, b) => a - b).join(',')}`
  }
  if (mode === 'monthly') {
    const d = clampInt(p.day, 1, 28, 1)
    return `${m} ${h} ${d} * *`
  }
  return String(p.cron || '0 9 * * *').trim()
}

export function inferCronValue(cron, timezone = 'Asia/Shanghai') {
  const text = String(cron || '').trim()
  const tz = timezone || 'Asia/Shanghai'
  const parts = text.split(/\s+/)
  if (parts.length === 5) {
    const [mi, h, dom, mon, dow] = parts
    if (mon === '*' && dom === '*' && dow === '*') {
      if (mi === '*' && h === '*') return { mode: 'minutes', params: { ...DEFAULT_PARAMS, every: 1 }, cron: text, timezone: tz }
      if (/^\*\/\d+$/.test(mi) && h === '*') {
        return { mode: 'minutes', params: { ...DEFAULT_PARAMS, every: Number(mi.slice(2)) }, cron: text, timezone: tz }
      }
      if (/^\d+$/.test(mi) && h === '*') {
        return { mode: 'hourly', params: { ...DEFAULT_PARAMS, minute: Number(mi) }, cron: text, timezone: tz }
      }
      if (/^\d+$/.test(mi) && /^\d+$/.test(h)) {
        return { mode: 'daily', params: { ...DEFAULT_PARAMS, minute: Number(mi), hour: Number(h) }, cron: text, timezone: tz }
      }
    }
    if (mon === '*' && dom === '*' && /^\d+$/.test(mi) && /^\d+$/.test(h) && /^[\d,]+$/.test(dow)) {
      return {
        mode: 'weekly',
        params: { ...DEFAULT_PARAMS, minute: Number(mi), hour: Number(h), days: dow.split(',').map(Number) },
        cron: text,
        timezone: tz,
      }
    }
    if (mon === '*' && dow === '*' && /^\d+$/.test(mi) && /^\d+$/.test(h) && /^\d+$/.test(dom)) {
      return {
        mode: 'monthly',
        params: { ...DEFAULT_PARAMS, minute: Number(mi), hour: Number(h), day: Number(dom) },
        cron: text,
        timezone: tz,
      }
    }
  }
  return { mode: 'custom', params: { ...DEFAULT_PARAMS, cron: text }, cron: text, timezone: tz }
}

export default function CronEditor({ value, onChange, compact = false }) {
  const v = value || DEFAULT_CRON_VALUE
  const mode = v.mode || 'daily'
  const params = { ...DEFAULT_PARAMS, ...(v.params || {}) }
  const timezone = v.timezone || 'Asia/Shanghai'
  const [preview, setPreview] = useState([])
  const [previewError, setPreviewError] = useState('')
  const [loadingPreview, setLoadingPreview] = useState(false)

  const cron = useMemo(() => buildCron(mode, params), [mode, params])

  useEffect(() => {
    let cancelled = false
    if (!cron || cron.split(/\s+/).length !== 5) {
      setPreview([])
      setPreviewError('Cron 需要 5 个字段：分 时 日 月 周')
      return undefined
    }
    setLoadingPreview(true)
    const tm = setTimeout(async () => {
      try {
        const res = await api(`/workflows/cron-preview?cron=${encodeURIComponent(cron)}&timezone=${encodeURIComponent(timezone)}`)
        if (!cancelled) {
          setPreview(res.items || [])
          setPreviewError('')
        }
      } catch (e) {
        if (!cancelled) {
          setPreview([])
          setPreviewError(errText(e))
        }
      } finally {
        if (!cancelled) setLoadingPreview(false)
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(tm)
    }
  }, [cron, timezone])

  const emit = (nextMode, nextParams, nextTz = timezone) => {
    const np = { ...DEFAULT_PARAMS, ...nextParams }
    onChange?.({
      mode: nextMode,
      params: np,
      cron: nextMode === 'custom' ? String(np.cron || '').trim() : buildCron(nextMode, np),
      timezone: nextTz,
    })
  }

  const setParam = (patch) => emit(mode, { ...params, ...patch })

  const modes = [
    { value: 'minutes', label: '按分钟' },
    { value: 'hourly', label: '每小时' },
    { value: 'daily', label: '每天' },
    { value: 'weekly', label: '每周' },
    { value: 'monthly', label: '每月' },
    { value: 'custom', label: '自定义' },
  ]

  return (
    <div className={`cron-editor ${compact ? 'compact' : ''}`}>
      <div className="cron-tabs">
        {modes.map((m) => (
          <button
            key={m.value}
            type="button"
            className={`cron-tab ${mode === m.value ? 'is-active' : ''}`}
            onClick={() => {
              const nextParams = { ...params }
              if (m.value === 'custom' && !nextParams.cron) nextParams.cron = cron
              emit(m.value, nextParams)
            }}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="cron-row">
        {mode === 'minutes' && (
          <div className="inline-field">
            每
            <input className="input input-sm w-70" type="number" min={1} max={59} value={params.every} onChange={(e) => setParam({ every: e.target.value })} />
            分钟执行一次
          </div>
        )}
        {mode === 'hourly' && (
          <div className="inline-field">
            每小时的第
            <input className="input input-sm w-70" type="number" min={0} max={59} value={params.minute} onChange={(e) => setParam({ minute: e.target.value })} />
            分执行
          </div>
        )}
        {mode === 'daily' && (
          <div className="inline-field">
            每天
            <input className="input input-sm w-70" type="number" min={0} max={23} value={params.hour} onChange={(e) => setParam({ hour: e.target.value })} />
            时
            <input className="input input-sm w-70" type="number" min={0} max={59} value={params.minute} onChange={(e) => setParam({ minute: e.target.value })} />
            分执行
          </div>
        )}
        {mode === 'weekly' && (
          <>
            <div className="weekday-picker">
              {WEEKDAYS.map((d) => {
                const active = (params.days || []).includes(d.value)
                return (
                  <button
                    key={d.value}
                    type="button"
                    className={`weekday-chip ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      const cur = params.days || []
                      const next = active ? cur.filter((x) => x !== d.value) : [...cur, d.value]
                      setParam({ days: next.length ? next : [d.value] })
                    }}
                  >
                    {d.label}
                  </button>
                )
              })}
            </div>
            <div className="inline-field">
              <input className="input input-sm w-70" type="number" min={0} max={23} value={params.hour} onChange={(e) => setParam({ hour: e.target.value })} />
              时
              <input className="input input-sm w-70" type="number" min={0} max={59} value={params.minute} onChange={(e) => setParam({ minute: e.target.value })} />
              分执行
            </div>
          </>
        )}
        {mode === 'monthly' && (
          <div className="inline-field">
            每月
            <input className="input input-sm w-70" type="number" min={1} max={28} value={params.day} onChange={(e) => setParam({ day: e.target.value })} />
            日
            <input className="input input-sm w-70" type="number" min={0} max={23} value={params.hour} onChange={(e) => setParam({ hour: e.target.value })} />
            时
            <input className="input input-sm w-70" type="number" min={0} max={59} value={params.minute} onChange={(e) => setParam({ minute: e.target.value })} />
            分执行
          </div>
        )}
        {mode === 'custom' && (
          <div className="form-stack">
            <input
              className="input mono"
              value={params.cron}
              onChange={(e) => setParam({ cron: e.target.value })}
              placeholder="分 时 日 月 周，例如 0 9 * * 1-5"
              spellCheck={false}
            />
            <div className="field-hint">5 个字段：分(0-59) 时(0-23) 日(1-31) 月(1-12) 周(0-7，0/7 为周日)。例：<code>*/30 * * * *</code> 每 30 分钟；<code>0 9 * * 1-5</code> 工作日 9 点。</div>
          </div>
        )}
      </div>

      <div className="cron-meta-row">
        <Field label="时区" className="cron-tz">
          <select className="select" value={timezone} onChange={(e) => emit(mode, params, e.target.value)}>
            {TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>{tz}</option>
            ))}
          </select>
        </Field>
        <div className="cron-expression">
          <span className="cron-label"><Clock3 size={13} /> Cron</span>
          <code>{cron || '—'}</code>
        </div>
      </div>

      <div className="cron-preview">
        <div className="cron-preview-head">
          <CalendarDays size={14} />
          接下来 5 次执行
          {loadingPreview && <span className="cron-loading">计算中…</span>}
        </div>
        {previewError ? (
          <div className="form-error">{previewError}</div>
        ) : preview.length ? (
          <div className="cron-next-list">
            {preview.map((p) => (
              <span key={p.utc} className="cron-next-chip">{fmtTime(p.utc, true)}</span>
            ))}
          </div>
        ) : (
          <div className="field-hint">保存后可在这里看到接下来 5 次执行时间（按所选时区）。</div>
        )}
      </div>
    </div>
  )
}
