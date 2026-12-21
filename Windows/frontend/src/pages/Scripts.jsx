import { useCallback, useEffect, useRef, useState } from 'react'
import {
  FileCode2,
  Pencil,
  Plus,
  Save,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { api, errText } from '../api'
import {
  ConfirmDialog,
  CopyButton,
  Drawer,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Spinner,
  useToast,
} from '../components/Ui.jsx'
import { fmtBytes, fmtTime } from '../util'

const RUNTIME_LABEL = { python: 'Python', node: 'Node.js' }

function UploadModal({ open, onClose, onUploaded }) {
  const toast = useToast()
  const inputRef = useRef(null)
  const [file, setFile] = useState(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    if (open) {
      setFile(null)
      setName('')
      setDescription('')
      setError('')
      if (inputRef.current) inputRef.current.value = ''
    }
  }, [open])

  const pick = (f) => {
    if (!f) return
    const low = f.name.toLowerCase()
    if (!low.endsWith('.py') && !low.endsWith('.js')) {
      setError('只支持 .py（Python）和 .js（Node.js）脚本文件')
      setFile(null)
      return
    }
    if (f.size > 512 * 1024) {
      setError('脚本文件不能超过 512KB')
      setFile(null)
      return
    }
    setError('')
    setFile(f)
    if (!name.trim()) setName(f.name.replace(/\.(py|js)$/i, ''))
  }

  const submit = async () => {
    if (!file) {
      setError('请选择脚本文件')
      return
    }
    setUploading(true)
    setError('')
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('name', name.trim())
      form.append('description', description)
      const res = await api('/scripts', { method: 'POST', form })
      toast(`脚本「${res.script.name}」已上传`)
      onUploaded?.(res.script)
      onClose?.()
    } catch (e) {
      setError(errText(e))
    } finally {
      setUploading(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={uploading ? undefined : onClose}
      title="上传脚本"
      subtitle="支持 Python（.py）与 Node.js（.js），UTF-8 编码，最大 512KB。"
      width={560}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={uploading}>取消</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={uploading || !file}>
            {uploading ? <Spinner size={14} /> : <UploadCloud size={15} />} 上传
          </button>
        </>
      }
    >
      <div className="form-stack">
        <input
          ref={inputRef}
          type="file"
          accept=".py,.js,text/x-python,application/javascript"
          hidden
          onChange={(e) => pick(e.target.files?.[0])}
        />
        <button type="button" className="upload-drop" onClick={() => inputRef.current?.click()}>
          {file ? <FileCode2 size={22} /> : <UploadCloud size={22} />}
          <span className="upload-title">{file ? file.name : '点击选择 .py / .js 文件'}</span>
          <span className="upload-hint">{file ? `${fmtBytes(file.size)} · 点击可重新选择` : '最大 512KB；上传后可在脚本库中在线编辑'}</span>
        </button>
        <Field label="脚本名称" hint="留空则使用文件名（不含扩展名）">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：天气格式化" maxLength={80} />
        </Field>
        <Field label="说明（可选）">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="这个脚本做什么、需要哪些参数" maxLength={300} />
        </Field>
        {error && <div className="form-error">{error}</div>}
      </div>
    </Modal>
  )
}

function EditDrawer({ scriptId, onClose, onSaved, onDeleted }) {
  const toast = useToast()
  const [script, setScript] = useState(null)
  const [loading, setLoading] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (!scriptId) return
    let cancelled = false
    setLoading(true)
    setScript(null)
    setDirty(false)
    api(`/scripts/${scriptId}`)
      .then((res) => {
        if (cancelled) return
        const s = res.script
        setScript(s)
        setCode(s.code || '')
        setName(s.name || '')
        setDescription(s.description || '')
      })
      .catch((e) => !cancelled && toast(errText(e), 'error'))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [scriptId, toast])

  const save = async () => {
    if (!script) return
    if (!name.trim()) {
      toast('脚本名称不能为空', 'error')
      return
    }
    setSaving(true)
    try {
      const res = await api(`/scripts/${script.id}`, { method: 'PUT', body: { name: name.trim(), description, code } })
      setScript(res.script)
      setDirty(false)
      toast('脚本已保存')
      onSaved?.()
    } catch (e) {
      toast(errText(e), 'error', '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const doDelete = async () => {
    if (!script) return
    setDeleting(true)
    try {
      await api(`/scripts/${script.id}`, { method: 'DELETE' })
      toast('脚本已删除')
      setConfirmDelete(false)
      onDeleted?.()
      onClose?.()
    } catch (e) {
      toast(errText(e), 'error', '无法删除')
      setConfirmDelete(false)
      onClose?.()
    } finally {
      setDeleting(false)
    }
  }

  const close = () => {
    if (dirty && !window.confirm('脚本有未保存的修改，确定关闭吗？')) return
    onClose?.()
  }

  return (
    <>
      <Drawer
        open={!!scriptId}
        onClose={saving ? undefined : close}
        title={script ? `编辑脚本 · ${script.name}` : '编辑脚本'}
        subtitle={script ? `${script.filename} · ${RUNTIME_LABEL[script.runtime] || script.runtime} · ${fmtBytes(script.size)}` : ''}
        width={760}
        footer={
          script && (
            <>
              <button type="button" className="btn btn-ghost btn-ghost-danger" onClick={() => setConfirmDelete(true)} disabled={saving}>
                <Trash2 size={14} /> 删除脚本
              </button>
              <div className="drawer-foot-right">
                {dirty && <span className="badge badge-warn">未保存</span>}
                <button type="button" className="btn btn-ghost" onClick={close} disabled={saving}>关闭</button>
                <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
                  {saving ? <Spinner size={14} /> : <Save size={15} />} 保存
                </button>
              </div>
            </>
          )
        }
      >
        {loading ? (
          <LoadingBlock text="正在读取脚本内容…" />
        ) : !script ? (
          <div className="form-error">脚本不存在</div>
        ) : (
          <div className="form-stack">
            <div className="grid-2">
              <Field label="脚本名称" required>
                <input className="input" value={name} onChange={(e) => { setName(e.target.value); setDirty(true) }} maxLength={80} />
              </Field>
              <Field label="说明">
                <input className="input" value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true) }} maxLength={300} />
              </Field>
            </div>
            <div className="code-head">
              <span className="field-label">代码（{RUNTIME_LABEL[script.runtime] || script.runtime} · UTF-8）</span>
              <CopyButton text={code} label="复制代码" className="btn btn-ghost btn-xs" />
            </div>
            <textarea
              className="input textarea code-area script-code"
              rows={22}
              value={code}
              onChange={(e) => { setCode(e.target.value); setDirty(true) }}
              spellCheck={false}
              wrap="off"
            />
            <div className="field-hint">
              <b>约定：</b>工作流运行时，脚本的 <code>stdin</code> 会收到一个 JSON 对象（“运行脚本”节点里配置的参数，值支持模板表达式）；脚本需向 <code>stdout</code> 输出合法 JSON（可以是整段 JSON，或最后一行合法 JSON）。<code>stderr</code> 与退出码会记入失败日志。Python 使用当前服务内置解释器；Node.js 需要服务器 PATH 中有 <code>node</code>。
            </div>
            <div className="field-hint">更新于 {fmtTime(script.updated_at, true)}</div>
          </div>
        )}
      </Drawer>
      <ConfirmDialog
        open={confirmDelete}
        title="删除脚本"
        message={script ? `确定删除脚本「${script.name}」吗？如果它正被工作流引用，需要先从工作流里移除。` : ''}
        confirmText="删除"
        danger
        loading={deleting}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={doDelete}
      />
    </>
  )
}

export default function Scripts() {
  const toast = useToast()
  const [scripts, setScripts] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await api('/scripts')
      setScripts(res.scripts || [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="page">
      <PageHeader
        title="脚本库"
        desc="上传 Python / Node.js 脚本，在工作流里用“运行脚本”节点定时执行或按接口返回结果执行，再把脚本返回的 JSON 拼进消息推送。"
        icon={FileCode2}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setUploadOpen(true)}>
            <Plus size={15} /> 上传脚本
          </button>
        }
      />

      <div className="callout">
        <UploadCloud size={17} />
        <div>
          <b>脚本约定：</b>stdin 传入 JSON 参数 → stdout 输出 JSON；默认超时 30 秒（节点里可调 1–300 秒）。只允许 <code>.py</code> 与 <code>.js</code>，单文件 ≤ 512KB，不支持在线安装 pip / npm 依赖。首版使用系统 Python 与 PATH 里的 node。
        </div>
      </div>

      {loading ? (
        <LoadingBlock text="正在读取脚本库…" />
      ) : scripts.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={FileCode2}
            title="脚本库还是空的"
            desc="上传第一个脚本：.py 用 python 运行，.js 用 node 运行；上传后可以在线编辑并直接在工作流节点里调用。"
            action={<button type="button" className="btn btn-primary" onClick={() => setUploadOpen(true)}><Plus size={15} /> 上传第一个脚本</button>}
          />
        </div>
      ) : (
        <div className="scripts-grid">
          {scripts.map((s) => (
            <div className="card script-card" key={s.id}>
              <div className="script-head">
                <span className={`script-icon runtime-${s.runtime}`}>
                  <FileCode2 size={19} />
                </span>
                <div className="script-title-wrap">
                  <div className="script-name">{s.name}</div>
                  <code className="script-filename">{s.filename}</code>
                </div>
              </div>
              {s.description ? <div className="script-desc">{s.description}</div> : <div className="script-desc script-desc-empty">没有填写说明</div>}
              <div className="script-meta">
                <span className={`badge runtime-badge-${s.runtime}`}>{RUNTIME_LABEL[s.runtime] || s.runtime}</span>
                <span>{fmtBytes(s.size)}</span>
                <span>更新于 {fmtTime(s.updated_at)}</span>
              </div>
              <div className="script-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(s.id)}>
                  <Pencil size={14} /> 查看 / 编辑
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={(s) => {
          load(true)
          setEditingId(s.id)
        }}
      />
      <EditDrawer
        scriptId={editingId}
        onClose={() => setEditingId(null)}
        onSaved={() => load(true)}
        onDeleted={() => load(true)}
      />
    </div>
  )
}
