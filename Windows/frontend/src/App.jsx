import { useCallback, useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import {
  BellRing,
  Bot,
  FileCode2,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Settings,
  Workflow,
  Zap,
} from 'lucide-react'
import { api } from './api'
import { ToastProvider } from './components/Ui.jsx'
import LoginPage from './pages/Login.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Robots from './pages/Robots.jsx'
import Studio from './pages/Studio.jsx'
import Instant from './pages/Instant.jsx'
import Workflows from './pages/Workflows.jsx'
import WorkflowEditor from './pages/WorkflowEditor.jsx'
import Scripts from './pages/Scripts.jsx'
import Logs from './pages/Logs.jsx'
import SettingsPage from './pages/Settings.jsx'

const NAV = [
  { to: '/', label: '总览', icon: LayoutDashboard, end: true },
  { to: '/studio', label: '消息工坊', icon: MessageSquareText },
  { to: '/instant', label: '即时消息', icon: Zap },
  { to: '/workflows', label: '工作流', icon: Workflow },
  { to: '/robots', label: '群机器人', icon: Bot },
  { to: '/scripts', label: '脚本库', icon: FileCode2 },
  { to: '/logs', label: '运行日志', icon: ScrollText },
  { to: '/settings', label: '系统设置', icon: Settings },
]

const TITLES = [
  { test: /^\/$/, title: '总览' },
  { test: /^\/studio/, title: '消息工坊' },
  { test: /^\/instant/, title: '即时消息' },
  { test: /^\/workflows\/[^/]+/, title: '工作流编辑器' },
  { test: /^\/workflows/, title: '工作流' },
  { test: /^\/robots/, title: '群机器人' },
  { test: /^\/scripts/, title: '脚本库' },
  { test: /^\/logs/, title: '运行日志' },
  { test: /^\/settings/, title: '系统设置' },
]

function Layout({ username, version, onLogout, onAuthed }) {
  const location = useLocation()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('rb-sidebar-collapsed') === '1')
  const isEditor = /^\/workflows\/[^/]+/.test(location.pathname)
  const title = TITLES.find((t) => t.test.test(location.pathname))?.title || ''

  const toggle = () => {
    setCollapsed((v) => {
      localStorage.setItem('rb-sidebar-collapsed', v ? '0' : '1')
      return !v
    })
  }

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''} ${isEditor ? 'is-editor' : ''}`}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark">
            <BellRing size={19} />
          </div>
          {!collapsed && (
            <div className="brand-text">
              <div className="brand-name">企微提醒台</div>
              <div className="brand-sub">REMINDER HUB</div>
            </div>
          )}
        </div>
        <nav className="sidebar-nav">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-item ${isActive ? 'is-active' : ''}`}
              title={collapsed ? item.label : undefined}
            >
              <item.icon size={18} />
              {!collapsed && <span>{item.label}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <NavLink
            to="/settings#changelog"
            className="sidebar-version"
            title="当前版本，点击查看版本更新记录"
          >
            {collapsed ? `v${version || '—'}` : `v${version || '—'} · 更新记录`}
          </NavLink>
          <button type="button" className="nav-item sidebar-toggle" onClick={toggle}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            {!collapsed && <span>收起侧栏</span>}
          </button>
          <div className="sidebar-user">
            <div className="avatar">{username?.slice(0, 1)?.toUpperCase() || 'A'}</div>
            {!collapsed && (
              <div className="user-meta">
                <div className="user-name">{username}</div>
                <div className="user-role">管理员</div>
              </div>
            )}
            <button type="button" className="icon-btn" title="退出登录" onClick={onLogout}>
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-wrap">
        {isEditor && (
          <div className="top-strip">
            <span className="top-strip-title">{title}</span>
            <span className="top-strip-user">{username}</span>
          </div>
        )}
        <main className={`content ${isEditor ? 'content-editor' : ''}`}>
          <Outlet context={{ username, onAuthed }} />
        </main>
      </div>
    </div>
  )
}

function Root() {
  const [status, setStatus] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const s = await api('/auth/status')
      setStatus(s)
      setLoadError('')
    } catch (e) {
      setLoadError(e?.message || '无法连接服务')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
    const onExpired = () => refresh()
    window.addEventListener('rb-auth-expired', onExpired)
    return () => window.removeEventListener('rb-auth-expired', onExpired)
  }, [refresh])

  const handleLogout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' })
    } catch {
      // ignore
    }
    await refresh()
  }

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="brand-mark brand-mark-lg">
          <BellRing size={26} />
        </div>
        <Loader2 size={22} className="spin" />
        <span>正在启动企微提醒台…</span>
      </div>
    )
  }

  if (loadError && !status) {
    return (
      <div className="boot-screen">
        <div className="boot-error">{loadError}</div>
        <button className="btn btn-primary" onClick={() => { setLoading(true); refresh() }}>
          重试
        </button>
      </div>
    )
  }

  if (!status?.authenticated) {
    return <LoginPage status={status} onAuthed={refresh} />
  }

  return (
    <Routes>
      <Route element={<Layout username={status.username} version={status.version} onLogout={handleLogout} onAuthed={refresh} />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/studio" element={<Studio />} />
        <Route path="/instant" element={<Instant />} />
        <Route path="/workflows" element={<Workflows />} />
        <Route path="/workflows/:workflowId" element={<WorkflowEditor />} />
        <Route path="/robots" element={<Robots />} />
        <Route path="/scripts" element={<Scripts />} />
        <Route path="/logs" element={<Logs />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  )
}
