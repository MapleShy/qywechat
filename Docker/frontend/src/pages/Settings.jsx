import { useCallback, useEffect, useState } from 'react'
import { useLocation, useOutletContext } from 'react-router-dom'
import {
  Eraser,
  FileCode2,
  History,
  Info,
  KeyRound,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  UserCog,
} from 'lucide-react'
import { api, errText } from '../api'
import {
  ConfirmDialog,
  CopyButton,
  Field,
  LoadingBlock,
  PageHeader,
  Spinner,
  useToast,
} from '../components/Ui.jsx'
import { fmtFull, fmtLimit } from '../util'

const SECRET_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

function ChangePasswordCard({ username }) {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (!current) return setError('请输入当前密码')
    if (next.length < 8) return setError('新密码至少需要 8 个字符')
    if (next !== confirm) return setError('两次输入的新密码不一致')
    setSaving(true)
    try {
      await api('/auth/change-password', { method: 'POST', body: { current_password: current, new_password: next } })
      setCurrent('')
      setNext('')
      setConfirm('')
      toast('密码已修改，下次登录请使用新密码')
    } catch (err) {
      setError(errText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="card settings-card">
      <div className="card-head">
        <div className="card-title"><UserCog size={16} /> 管理员账号</div>
        <span className="card-hint">当前账号：{username || '—'}</span>
      </div>
      <form className="form-stack" onSubmit={submit}>
        <Field label="当前密码" required>
          <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" placeholder="输入当前密码" />
        </Field>
        <div className="grid-2">
          <Field label="新密码" required hint="至少 8 个字符">
            <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" placeholder="至少 8 个字符" />
          </Field>
          <Field label="确认新密码" required>
            <input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" placeholder="再输入一次" />
          </Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="card-actions">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? <Spinner size={14} /> : <Save size={15} />} 修改密码
          </button>
          <span className="field-hint">单管理员模式；登录状态保持 7 天，退出登录后需重新输入密码。</span>
        </div>
      </form>
    </section>
  )
}

function SecretsCard() {
  const toast = useToast()
  const [secrets, setSecrets] = useState([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await api('/secrets')
      setSecrets(res.secrets || [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const key = name.trim()
    if (!SECRET_NAME_RE.test(key)) return setError('密钥名只能包含字母、数字、下划线，且不能以数字开头（最长 64 位）')
    if (!value) return setError('密钥值不能为空')
    setSaving(true)
    try {
      await api(`/secrets/${encodeURIComponent(key)}`, { method: 'PUT', body: { value } })
      toast(`密钥 ${key} 已保存`)
      setName('')
      setValue('')
      await load()
    } catch (err) {
      setError(errText(err))
    } finally {
      setSaving(false)
    }
  }

  const doDelete = async () => {
    if (!removing) return
    setDeleting(true)
    try {
      await api(`/secrets/${encodeURIComponent(removing.name)}`, { method: 'DELETE' })
      toast(`密钥 ${removing.name} 已删除`)
      setRemoving(null)
      await load()
    } catch (e) {
      toast(errText(e), 'error')
      setRemoving(null)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <section className="card settings-card">
      <div className="card-head">
        <div className="card-title"><KeyRound size={16} /> 密钥库</div>
        <span className="card-hint">{secrets.length} 个密钥</span>
      </div>
      <div className="field-hint settings-lead">
        把第三方接口的 Token、AppSecret 等存到这里，在工作流（HTTP 请求头 / 认证 / 任何模板）里用 <code>{'{{ secrets.NAME }}'}</code> 引用。
        密钥使用本机 Fernet 密钥加密存储，接口只返回掩码；运行日志和推送日志中会自动替换为 <code>••••••</code>。
      </div>

      <form className="secret-form" onSubmit={submit}>
        <input className="input mono" value={name} onChange={(e) => setName(e.target.value)} placeholder="密钥名，如 WEATHER_API_KEY" spellCheck={false} maxLength={64} />
        <input className="input" type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder="密钥值（保存后不再显示）" autoComplete="new-password" maxLength={8192} />
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? <Spinner size={14} /> : <Save size={15} />} 保存密钥
        </button>
      </form>
      {error && <div className="form-error">{error}</div>}

      {loading ? (
        <LoadingBlock text="正在读取密钥库…" />
      ) : secrets.length === 0 ? (
        <div className="muted-block">还没有保存任何密钥。</div>
      ) : (
        <div className="secret-list">
          {secrets.map((s) => (
            <div className="secret-row" key={s.name}>
              <code className="secret-name">{s.name}</code>
              <span className="secret-mask">{s.masked || '••••••••'}</span>
              <span className="secret-time">更新于 {fmtFull(s.updated_at)}</span>
              <CopyButton text={`{{ secrets.${s.name} }}`} label="复制引用" className="btn btn-ghost btn-xs" />
              <button type="button" className="icon-btn icon-btn-danger" title="删除密钥" onClick={() => setRemoving(s)}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!removing}
        title="删除密钥"
        message={removing ? `确定删除密钥「${removing.name}」吗？引用它的工作流在运行时会取不到值。` : ''}
        confirmText="删除"
        danger
        loading={deleting}
        onCancel={() => setRemoving(null)}
        onConfirm={doDelete}
      />
    </section>
  )
}

function RuntimeCard() {
  const toast = useToast()
  const [info, setInfo] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    try {
      setInfo(await api(`/runtime${refresh ? '?refresh=1' : ''}`))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  if (loading && !info) {
    return (
      <section className="card settings-card">
        <div className="card-head"><div className="card-title"><Server size={16} /> 运行环境</div></div>
        <LoadingBlock text="正在读取运行环境…" />
      </section>
    )
  }

  const rows = info
    ? [
        ['服务名称', `${info.app_name} v${info.version}`],
        ['Python', info.python_version],
        ['Node.js', info.node_available ? `${info.node_version || '可用'}（脚本节点可运行 .js）` : '未检测到 node，.js 脚本无法运行（.py 不受影响）'],
        ['默认时区', info.default_timezone],
        ['日志保留', `${info.log_retention_days} 天（每小时自动清理）`],
        ['企微接口地址', info.wecom_api_base],
        ['数据目录', info.data_dir],
      ]
    : []

  return (
    <section className="card settings-card">
      <div className="card-head">
        <div className="card-title"><Server size={16} /> 运行环境</div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => load(true)} disabled={loading}>
          {loading ? <Spinner size={13} /> : <RefreshCw size={14} />} 重新检测
        </button>
      </div>
      <div className="kv-table">
        {rows.map(([k, v]) => (
          <div className="kv-row-static" key={k}>
            <span className="kv-key">{k}</span>
            <span className="kv-val">{v}</span>
          </div>
        ))}
      </div>
      <div className="field-hint settings-lead">
        以上均为只读信息。数据目录包含 SQLite 数据库、加密密钥 <code>secret.key</code>、上传素材与脚本；备份时请整体复制 <code>data/</code> 目录，<code>secret.key</code> 丢失后已保存的 Webhook 与密钥将无法解密。
      </div>
    </section>
  )
}

function VersionCard() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [updateMsg, setUpdateMsg] = useState('')
  const [updateKind, setUpdateKind] = useState('info')

  useEffect(() => {
    let alive = true
    api('/changelog')
      .then((res) => { if (alive) setData(res) })
      .catch((e) => { if (alive) setError(errText(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  const waitForUpdate = async (oldVersion) => {
    const deadline = Date.now() + 150000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      try {
        const response = await fetch('/api/health', { cache: 'no-store' })
        if (!response.ok) continue
        const health = await response.json()
        if (health.version && health.version !== oldVersion) {
          setUpdateKind('success')
          setUpdateMsg(`已更新到 v${health.version}，页面即将刷新…`)
          setTimeout(() => window.location.reload(), 1500)
          return
        }
      } catch {
        // 容器更新期间会短暂连不上，继续等待它重新起来。
      }
    }
    setChecking(false)
    setUpdateKind('info')
    setUpdateMsg('检查请求已发送；若发现新版本，容器稍后会自动重启并生效。')
  }

  const triggerUpdate = async () => {
    if (!data || checking) return
    setChecking(true)
    setUpdateKind('info')
    setUpdateMsg('正在检测更新并请求 Watchtower 检查镜像…')
    try {
      const res = await api('/update', { method: 'POST' })
      setUpdateMsg(res.message || '已开始检测更新…')
      await waitForUpdate(data.version)
    } catch (e) {
      setChecking(false)
      setUpdateKind('error')
      setUpdateMsg(errText(e))
    }
  }

  return (
    <section className="card settings-card version-card" id="changelog">
      <div className="card-head">
        <div className="card-title"><History size={16} /> 版本与更新记录</div>
        <div className="version-head-actions">
          {data?.version && <span className="badge badge-type">当前 v{data.version}</span>}
          {data && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={triggerUpdate} disabled={checking}>
              {checking ? <Spinner size={14} /> : <RefreshCw size={14} />} {checking ? '正在更新…' : '检测更新'}
            </button>
          )}
        </div>
      </div>
      {loading && !data ? (
        <LoadingBlock text="正在读取版本更新记录…" />
      ) : error ? (
        <div className="form-error">{error}</div>
      ) : data && (
        <>
          <div className="version-banner">
            <div>
              <div className="version-kicker">当前版本</div>
              <div className="version-number">v{data.version}</div>
            </div>
            <p className="version-note">
              Docker 自动更新版会在新镜像发布后由 Watchtower 拉取并重建容器，数据卷保持不变。
            </p>
          </div>
          {updateMsg && <div className={`update-message update-${updateKind}`}>{updateMsg}</div>}
          <ol className="changelog-list">
            {(data.entries || []).map((entry) => (
              <li className="changelog-item" key={entry.version}>
                <div className="changelog-head">
                  <span className="changelog-version">v{entry.version}</span>
                  {entry.version === data.version && <span className="badge badge-ok">当前</span>}
                  <span className="changelog-date">{entry.date}</span>
                </div>
                <div className="changelog-title">{entry.title}</div>
                <ul className="changelog-changes">
                  {(entry.changes || []).map((change, index) => (
                    <li key={index}>{change}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}

function MaintenanceCard() {
  const toast = useToast()
  const [purging, setPurging] = useState(false)
  const [showing, setShowing] = useState(false)
  const [result, setResult] = useState(null)

  const purge = async () => {
    setPurging(true)
    try {
      const res = await api('/maintenance/purge-logs', { method: 'POST' })
      setResult(res)
      setShowing(true)
      toast(`已清理运行记录 ${res.flow_runs ?? 0} 条、推送记录 ${res.push_logs ?? 0} 条`)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setPurging(false)
    }
  }

  return (
    <section className="card settings-card">
      <div className="card-head">
        <div className="card-title"><ShieldCheck size={16} /> 安全与维护</div>
      </div>
      <ul className="settings-list">
        <li>群机器人 Webhook 只显示掩码与末 4 位，数据库中以加密形式保存。</li>
        <li>默认仅监听 <code>127.0.0.1</code>（Windows 版）；如部署到 NAS / Docker，请只在内网或 VPN 中访问，并设置强密码。</li>
        <li>运行日志与推送日志保留 7 天，服务每小时自动清理，也可手动清理。</li>
        <li>工作流运行中不会并发执行同一流程；错过的定时不补跑，记录为“已跳过”。</li>
      </ul>
      <div className="card-actions maintenance-actions">
        <button type="button" className="btn btn-ghost btn-ghost-danger" onClick={purge} disabled={purging}>
          {purging ? <Spinner size={14} /> : <Eraser size={15} />} 立即清理 7 天前的日志
        </button>
        {showing && result && (
          <span className="field-hint">
            已清理：运行记录 {result.flow_runs ?? 0} 条、推送记录 {result.push_logs ?? 0} 条（截止 {fmtFull(result.cutoff)}）。
          </span>
        )}
      </div>
    </section>
  )
}

function ScriptLimitCard() {
  const toast = useToast()
  const [limits, setLimits] = useState(null)
  const [kb, setKb] = useState('512')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const apply = (data) => {
    setLimits(data)
    setKb(String(Math.round((data?.script_max_bytes ?? 512 * 1024) / 1024)))
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      apply(await api('/settings'))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  const minKb = Math.round((limits?.script_max_bytes_min ?? 1024) / 1024)
  const maxKb = Math.round((limits?.script_max_bytes_max ?? 50 * 1024 * 1024) / 1024)
  const defaultKb = Math.round((limits?.script_max_bytes_default ?? 512 * 1024) / 1024)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const value = Number(kb)
    if (!Number.isInteger(value) || value < minKb || value > maxKb) {
      setError(`请输入 ${minKb}–${maxKb} 之间的整数（单位 KB）`)
      return
    }
    setSaving(true)
    try {
      const res = await api('/settings', { method: 'PUT', body: { script_max_bytes: value * 1024 } })
      apply(res)
      toast(`脚本大小上限已保存为 ${fmtLimit(res.script_max_bytes)}`)
    } catch (err) {
      setError(errText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="card settings-card script-limit-card">
      <div className="card-head">
        <div className="card-title"><FileCode2 size={16} /> 脚本上传上限</div>
        <span className="card-hint">当前 {limits ? fmtLimit(limits.script_max_bytes) : '读取中…'}</span>
      </div>
      <div className="field-hint settings-lead">
        脚本库上传文件、在线保存脚本都按这个上限校验；调整后立即生效，无需重启，刷新「脚本库」页面即可。默认 {defaultKb} KB，允许范围 {minKb}–{maxKb} KB（最大 50 MB）。
      </div>
      {loading && !limits ? (
        <LoadingBlock text="正在读取脚本设置…" />
      ) : (
        <form className="form-stack" onSubmit={submit} noValidate>
          <Field label="单脚本最大大小（KB）" hint={`例如 512 = 512KB，1024 = 1MB；默认 ${defaultKb} KB`}>
            <input
              className="input"
              type="number"
              min={minKb}
              max={maxKb}
              step={1}
              value={kb}
              onChange={(e) => setKb(e.target.value)}
              disabled={saving}
            />
          </Field>
          {error && <div className="form-error">{error}</div>}
          <div className="card-actions">
            <button type="submit" className="btn btn-primary" disabled={saving || loading}>
              {saving ? <Spinner size={14} /> : <Save size={15} />} 保存上限
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setKb(String(defaultKb)); setError('') }} disabled={saving}>
              填入默认值
            </button>
            <span className="field-hint">保存后脚本库的上传与保存校验立即使用新上限。</span>
          </div>
        </form>
      )}
    </section>
  )
}

export default function SettingsPage() {
  const { username } = useOutletContext() || {}
  const location = useLocation()

  useEffect(() => {
    if (location.hash === '#changelog') {
      const target = document.getElementById('changelog')
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash])

  return (
    <div className="page">
      <PageHeader
        title="系统设置"
        desc="管理员账号、密钥库、脚本上传上限、运行环境、版本更新记录与日志维护。所有敏感信息加密保存，页面与日志只显示掩码。"
        icon={ShieldCheck}
      />
      <div className="callout">
        <Info size={17} />
        <div>
          <b>安全提示：</b>企业微信 Webhook 的 key 等同于发消息的凭证，不要提交到 GitHub 或发到公开群里；Windows 版默认只监听本机 <code>127.0.0.1:8765</code>，Docker 版默认监听 <code>0.0.0.0</code>，请只在内网 / VPN 中使用并设置强密码。
        </div>
      </div>
      <div className="settings-grid">
        <div className="settings-col">
          <ChangePasswordCard username={username} />
          <SecretsCard />
        </div>
        <div className="settings-col">
          <VersionCard />
          <RuntimeCard />
          <ScriptLimitCard />
          <MaintenanceCard />
        </div>
      </div>
    </div>
  )
}
