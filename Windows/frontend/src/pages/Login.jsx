import { useState } from 'react'
import {
  BellRing,
  Clock3,
  Eye,
  EyeOff,
  Loader2,
  MessageSquareText,
  ShieldCheck,
  Workflow,
} from 'lucide-react'
import { api, errText } from '../api'

export default function LoginPage({ status, onAuthed }) {
  const setup = !!status?.needs_setup
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (setup) {
      if (password.length < 8) return setError('密码至少需要 8 个字符')
      if (password !== confirm) return setError('两次输入的密码不一致')
      if (!username.trim()) return setError('请填写管理员用户名')
    }
    setLoading(true)
    try {
      if (setup) {
        await api('/auth/setup', { method: 'POST', body: { username: username.trim(), password } })
      } else {
        await api('/auth/login', { method: 'POST', body: { username: username.trim(), password } })
      }
      await onAuthed()
    } catch (err) {
      setError(errText(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-glow login-glow-a" />
      <div className="login-glow login-glow-b" />
      <div className="login-shell">
        <section className="login-hero">
          <div className="brand-mark brand-mark-lg">
            <BellRing size={26} />
          </div>
          <div className="login-kicker">WECOM REMINDER HUB</div>
          <h1 className="login-title">企微提醒台</h1>
          <p className="login-lead">
            把企业微信群机器人、消息工坊、定时调度、第三方接口和脚本，收进一个可以自己拖、自己拼的自动化工作台。
          </p>
          <div className="login-features">
            <div className="login-feature">
              <span className="lf-icon">
                <MessageSquareText size={17} />
              </span>
              <div>
                <b>消息工坊</b>
                <span>8 类原生消息自由组合，保存为可复用消息包</span>
              </div>
            </div>
            <div className="login-feature">
              <span className="lf-icon">
                <Workflow size={17} />
              </span>
              <div>
                <b>可视化工作流</b>
                <span>HTTP、脚本、条件分支、循环、变量全在画布上连</span>
              </div>
            </div>
            <div className="login-feature">
              <span className="lf-icon">
                <Clock3 size={17} />
              </span>
              <div>
                <b>定时与日志</b>
                <span>Cron 触发器、运行轨迹、推送记录保留 7 天</span>
              </div>
            </div>
          </div>
          <div className="login-footnote">
            <ShieldCheck size={14} /> 单管理员本地部署 · Webhook 与密钥加密存储
            {status?.version && <span className="login-version"> · v{status.version}</span>}
          </div>
        </section>

        <section className="login-card">
          <div className="login-card-head">
            <div className="login-card-badge">{setup ? '首次使用' : '管理员登录'}</div>
            <h2>{setup ? '创建管理员账号' : '欢迎回来'}</h2>
            <p>{setup ? '账号只保存在这台机器的数据目录里，之后用它登录控制台。' : `使用管理员账号登录${status?.app_name ? `「${status.app_name}」` : ''}。`}</p>
          </div>
          <form onSubmit={submit} className="login-form">
            <label className="field">
              <span className="field-label">用户名</span>
              <input
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                placeholder="admin"
                autoFocus={!setup}
              />
            </label>
            <label className="field">
              <span className="field-label">{setup ? '设置密码' : '密码'}</span>
              <div className="input-affix">
                <input
                  className="input"
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={setup ? 'new-password' : 'current-password'}
                  placeholder={setup ? '至少 8 个字符' : '输入密码'}
                  autoFocus={setup}
                />
                <button type="button" className="affix-btn" onClick={() => setShowPw((v) => !v)} tabIndex={-1}>
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>
            {setup && (
              <label className="field">
                <span className="field-label">确认密码</span>
                <input
                  className="input"
                  type={showPw ? 'text' : 'password'}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  placeholder="再输入一次密码"
                />
              </label>
            )}
            {error && <div className="form-error">{error}</div>}
            <button className="btn btn-primary btn-lg login-submit" disabled={loading}>
              {loading && <Loader2 size={16} className="spin" />}
              {setup ? '创建并进入控制台' : '登录'}
            </button>
          </form>
          <div className="login-card-foot">
            {setup ? '初始化完成后，可在「系统设置」里修改密码和查看运行环境。' : '登录状态保持 7 天，Cookie 仅本站可用。'}
          </div>
        </section>
      </div>
    </div>
  )
}
