import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
const ToastCtx = createContext({ toast: () => {} })

export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const timers = useRef(new Map())

  const remove = useCallback((id) => {
    setItems((list) => list.filter((t) => t.id !== id))
    const tm = timers.current.get(id)
    if (tm) {
      clearTimeout(tm)
      timers.current.delete(id)
    }
  }, [])

  const toast = useCallback(
    (message, type = 'success', title = '') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      setItems((list) => [...list.slice(-3), { id, message, type, title }])
      const tm = setTimeout(() => remove(id), 4200)
      timers.current.set(id, tm)
    },
    [remove],
  )

  useEffect(() => {
    const map = timers.current
    return () => {
      map.forEach((tm) => clearTimeout(tm))
    }
  }, [])

  return (
    <ToastCtx.Provider value={{ toast }}>
      {children}
      {createPortal(
        <div className="toast-stack" aria-live="polite">
          {items.map((t) => (
            <div key={t.id} className={`toast toast-${t.type}`}>
              <span className="toast-icon">
                {t.type === 'success' ? (
                  <CheckCircle2 size={18} />
                ) : t.type === 'error' ? (
                  <XCircle size={18} />
                ) : (
                  <Info size={18} />
                )}
              </span>
              <div className="toast-body">
                {t.title && <div className="toast-title">{t.title}</div>}
                <div className="toast-msg">{t.message}</div>
              </div>
              <button className="toast-close" onClick={() => remove(t.id)} aria-label="关闭">
                <X size={15} />
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  )
}

export function useToast() {
  return useContext(ToastCtx).toast
}

// ---------------------------------------------------------------------------
// Basic building blocks
// ---------------------------------------------------------------------------
export function Spinner({ size = 16, className = '' }) {
  return <Loader2 size={size} className={`spin ${className}`} />
}

export function LoadingBlock({ text = '加载中…' }) {
  return (
    <div className="loading-block">
      <Spinner size={20} />
      <span>{text}</span>
    </div>
  )
}

export function Field({ label, hint, required, children, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">
        {label}
        {required && <span className="req">*</span>}
      </span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

export function Toggle({ checked, onChange, disabled = false, label, hint }) {
  return (
    <label className={`toggle-wrap ${disabled ? 'is-disabled' : ''}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={`toggle ${checked ? 'is-on' : ''}`}
        onClick={() => !disabled && onChange?.(!checked)}
      >
        <span className="toggle-knob" />
      </button>
      {(label || hint) && (
        <span className="toggle-text">
          {label && <span className="toggle-label">{label}</span>}
          {hint && <span className="toggle-hint">{hint}</span>}
        </span>
      )}
    </label>
  )
}

export function KvEditor({
  pairs,
  onChange,
  addLabel = '添加一行',
  keyPlaceholder = '名称',
  valuePlaceholder = '值，支持 {{ 模板 }}',
}) {
  const list = Array.isArray(pairs) ? pairs : []
  const patch = (idx, key, val) => onChange(list.map((p, i) => (i === idx ? { ...p, [key]: val } : p)))
  return (
    <div className="kv-editor">
      {list.map((p, idx) => (
        <div className="kv-row" key={idx}>
          <input
            className="input input-sm mono"
            value={p.key ?? ''}
            onChange={(e) => patch(idx, 'key', e.target.value)}
            placeholder={keyPlaceholder}
            spellCheck={false}
          />
          <input
            className="input input-sm"
            value={p.value ?? ''}
            onChange={(e) => patch(idx, 'value', e.target.value)}
            placeholder={valuePlaceholder}
            spellCheck={false}
          />
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            title="删除这一行"
            onClick={() => onChange(list.filter((_, i) => i !== idx))}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-xs btn-dashed" onClick={() => onChange([...list, { key: '', value: '' }])}>
        <Plus size={13} /> {addLabel}
      </button>
    </div>
  )
}

export function PageHeader({ title, desc, actions, icon: Icon }) {
  return (
    <div className="page-header">
      <div className="page-heading">
        <h1 className="page-title">
          {Icon && <Icon size={22} className="page-title-icon" />}
          {title}
        </h1>
        {desc && <p className="page-desc">{desc}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  )
}

export function SearchInput({ value, onChange, placeholder = '搜索…', className = '' }) {
  return (
    <div className={`search-input ${className}`}>
      <Search size={15} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      {value && (
        <button type="button" className="search-clear" onClick={() => onChange('')} aria-label="清空">
          <X size={13} />
        </button>
      )}
    </div>
  )
}

const STATUS_TEXT = {
  running: '运行中',
  success: '成功',
  failed: '失败',
  skipped: '已跳过',
}

export function StatusBadge({ status, label }) {
  const text = label || STATUS_TEXT[status] || status || '—'
  return (
    <span className={`badge badge-status badge-${status || 'neutral'}`}>
      {status === 'running' && <Spinner size={12} />}
      {text}
    </span>
  )
}

export function TypeBadge({ type, children }) {
  return <span className={`badge badge-type type-${type}`}>{children || type}</span>
}

export function EmptyState({ icon: Icon, title, desc, action, compact = false }) {
  return (
    <div className={`empty-state ${compact ? 'compact' : ''}`}>
      {Icon && (
        <div className="empty-icon">
          <Icon size={26} />
        </div>
      )}
      <div className="empty-title">{title}</div>
      {desc && <div className="empty-desc">{desc}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  )
}

export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to legacy copy
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    ta.style.top = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export function CopyButton({ text, label = '复制', className = 'btn btn-ghost btn-sm', onCopied }) {
  const toast = useToast()
  const [done, setDone] = useState(false)
  const handle = async () => {
    const ok = await copyToClipboard(typeof text === 'string' ? text : JSON.stringify(text, null, 2))
    if (ok) {
      setDone(true)
      onCopied?.()
      setTimeout(() => setDone(false), 1600)
    } else {
      toast('复制失败，请手动选中文本复制', 'error')
    }
  }
  return (
    <button type="button" className={className} onClick={handle}>
      {done ? <Check size={14} /> : <Copy size={14} />}
      {done ? '已复制' : label}
    </button>
  )
}

export function ByteCounter({ text, limit }) {
  const n = new TextEncoder().encode(text || '').length
  const over = n > limit
  return (
    <span className={`byte-counter ${over ? 'is-over' : ''}`}>
      {n} / {limit} 字节{over ? '（超出限制）' : ''}
    </span>
  )
}

export function JsonBlock({ data, empty = '无', maxHeight = 280 }) {
  if (data === null || data === undefined || data === '') {
    return <div className="json-empty">{empty}</div>
  }
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  return (
    <div className="json-block-wrap">
      <CopyButton text={text} className="btn btn-ghost btn-xs json-copy" />
      <pre className="json-block" style={{ maxHeight }}>
        {text}
      </pre>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------
function useEscape(open, onClose) {
  useEffect(() => {
    if (!open) return undefined
    const handle = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [open, onClose])
}

export function Modal({ open, onClose, title, subtitle, children, footer, width = 560, closable = true }) {
  useEscape(open, closable ? onClose : undefined)
  if (!open) return null
  return createPortal(
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && closable) onClose?.()
      }}
    >
      <div className="modal" style={{ width: `min(${width}px, calc(100vw - 32px))` }} role="dialog" aria-modal="true">
        {(title || closable) && (
          <div className="modal-head">
            <div>
              {title && <div className="modal-title">{title}</div>}
              {subtitle && <div className="modal-subtitle">{subtitle}</div>}
            </div>
            {closable && (
              <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
                <X size={18} />
              </button>
            )}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Drawer({ open, onClose, title, subtitle, children, footer, width = 560 }) {
  useEscape(open, onClose)
  if (!open) return null
  return createPortal(
    <div
      className="overlay overlay-drawer"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <aside className="drawer" style={{ width: `min(${width}px, 100vw)` }} role="dialog" aria-modal="true">
        <div className="drawer-head">
          <div>
            <div className="modal-title">{title}</div>
            {subtitle && <div className="modal-subtitle">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </div>,
    document.body,
  )
}

export function ConfirmDialog({
  open,
  title = '请确认',
  message,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      open={open}
      onClose={loading ? undefined : onCancel}
      title={title}
      width={440}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={loading}>
            {cancelText}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading && <Spinner size={14} />}
            {confirmText}
          </button>
        </>
      }
    >
      <div className="confirm-body">
        {danger && (
          <div className="confirm-icon">
            <AlertTriangle size={20} />
          </div>
        )}
        <div className="confirm-text">{message}</div>
      </div>
    </Modal>
  )
}
