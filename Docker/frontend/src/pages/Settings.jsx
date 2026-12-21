import { useCallback, useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import {
  Eraser,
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
import { fmtFull } from '../util'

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

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setInfo(await api('/runtime'))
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
        <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={loading}>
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

export default function SettingsPage() {
  const { username } = useOutletContext() || {}
  return (
    <div className="page">
      <PageHeader
        title="系统设置"
        desc="管理员账号、密钥库、运行环境与日志维护。所有敏感信息加密保存，页面与日志只显示掩码。"
        icon={ShieldCheck}
      />
      <div className="callout">
        <Info size={17} />
        <div>
          <b>安全提示：</b>企业微信 Webhook 的 key 等同于发消息的凭证，不要提交到 GitHub 或发到公开群里；本 Windows 版默认只监听本机 <code>127.0.0.1:8765</code>。
        </div>
      </div>
      <div className="settings-grid">
        <div className="settings-col">
          <ChangePasswordCard username={username} />
          <SecretsCard />
        </div>
        <div className="settings-col">
          <RuntimeCard />
          <MaintenanceCard />
        </div>
      </div>
    </div>
  )
}
