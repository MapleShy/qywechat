import { useCallback, useEffect, useRef, useState } from 'react'
import {
  FileCode2,
  FlaskConical,
  Pencil,
  PlayCircle,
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
  JsonBlock,
  KvEditor,
  LoadingBlock,
  Modal,
  PageHeader,
  Spinner,
  useToast,
} from '../components/Ui.jsx'
import { fmtBytes, fmtLimit, fmtTime } from '../util'

const RUNTIME_LABEL = { python: 'Python', node: 'Node.js' }
const DEFAULT_SCRIPT_LIMIT = 512 * 1024

function parseArgValue(raw) {
  const text = String(raw ?? '')
  const trimmed = text.trim()
  if (trimmed === '') return ''
  try {
    return JSON.parse(trimmed)
  } catch {
    return text
  }
}

function buildArgs(params) {
  const args = {}
  for (const p of Array.isArray(params) ? params : []) {
    const key = String(p?.key ?? '').trim()
    if (!key) continue
    args[key] = parseArgValue(p?.value ?? '')
  }
  return args
}

function UploadModal({ open, onClose, onUploaded, maxBytes = DEFAULT_SCRIPT_LIMIT }) {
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
    if (f.size > maxBytes) {
      setError(`脚本文件不能超过 ${fmtLimit(maxBytes)}`)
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
      subtitle={`支持 Python（.py）与 Node.js（.js），UTF-8 编码，最大 ${fmtLimit(maxBytes)}。`}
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
          <span className="upload-hint">{file ? `${fmtBytes(file.size)} · 点击可重新选择` : `最大 ${fmtLimit(maxBytes)}；上传后可在脚本库中在线编辑`}</span>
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

function EditDrawer({ scriptId, autoFocusTest, onClose, onSaved, onDeleted }) {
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
  const [testParams, setTestParams] = useState([])
  const [testTimeout, setTestTimeout] = useState(30)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const testPanelRef = useRef(null)
  const testResultRef = useRef(null)

  useEffect(() => {
    if (!scriptId) return
    let cancelled = false
    setLoading(true)
    setScript(null)
    setDirty(false)
    setTestParams([])
    setTestTimeout(30)
    setTestResult(null)
    setTesting(false)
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

  useEffect(() => {
    if (!script || !autoFocusTest || loading) return
    const timer = setTimeout(() => {
      testPanelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 120)
    return () => clearTimeout(timer)
  }, [script, autoFocusTest, loading])

  useEffect(() => {
    if (!testResult) return
    const timer = setTimeout(() => {
      testResultRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 80)
    return () => clearTimeout(timer)
  }, [testResult])

  const runTest = async () => {
    if (!script) return
    if (dirty) {
      toast('脚本有未保存修改，请先保存再测试', 'error')
      return
    }
    const args = buildArgs(testParams)
    const timeout = Number(testTimeout)
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300) {
      toast('超时时间必须是 1 到 300 的整数', 'error')
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await api(`/scripts/${script.id}/test`, { method: 'POST', body: { args, timeout } })
      setTestResult(res)
      if (res.ok) toast(`测试通过 · ${res.duration_ms ?? 0} ms`)
      else toast(res.error || '测试失败', 'error', '脚本测试未通过')
    } catch (e) {
      const msg = errText(e)
      setTestResult({ ok: false, error: msg })
      toast(msg, 'error', '测试失败')
    } finally {
      setTesting(false)
    }
  }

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
      setTestResult(null)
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

            <div className="panel-block script-test-panel" ref={testPanelRef}>
              <div className="panel-block-title">
                <FlaskConical size={14} /> 测试脚本
              </div>
              <div className="field-hint">
                上传/保存后可直接在这里试跑：<code>stdin</code> 传下面添加的参数对象，查看 <code>stdout</code> 解析出的 JSON、
                <code>stderr</code> 与耗时。测试使用已保存的版本，不会写入工作流运行日志或推送记录。
              </div>
              <Field
                label="测试参数（stdin JSON 对象）"
                hint={dirty ? '当前有未保存修改，请先保存再测试' : '点「添加参数」逐个填写参数名和值，不需要参数时留空即可。值按 JSON 自动识别类型：5 → 数字，true → 布尔，"5" → 字符串，其余按纯文本传入。'}
              >
                <KvEditor
                  pairs={testParams}
                  onChange={setTestParams}
                  addLabel="添加参数"
                  keyPlaceholder="参数名"
                  valuePlaceholder="值，如 5 / hello / true"
                />
              </Field>
              {testParams.length > 0 && (
                <div className="field-hint">将作为 stdin 传入：<code>{JSON.stringify(buildArgs(testParams))}</code></div>
              )}
              <div className="script-test-actions">
                <Field label="超时（秒）" className="script-test-timeout">
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={300}
                    value={testTimeout}
                    onChange={(e) => setTestTimeout(e.target.value)}
                    disabled={testing}
                  />
                </Field>
                <button type="button" className="btn btn-primary script-test-run" onClick={runTest} disabled={testing || dirty}>
                  {testing ? <Spinner size={14} /> : <PlayCircle size={15} />}
                  {testing ? '运行中…' : '运行测试'}
                </button>
              </div>
              {dirty && <div className="field-hint">当前代码/名称有未保存修改，请先点右下角「保存」后再测试。</div>}
              {testResult && (
                <div ref={testResultRef} className={`test-result script-test-result ${testResult.ok ? 'is-ok' : 'is-bad'}`}>
                  <div className="test-result-head">
                    <b>{testResult.ok ? '测试通过' : '测试失败'}</b>
                    {testResult.ok && testResult.duration_ms !== undefined && <span>{testResult.duration_ms} ms</span>}
                    {testResult.ok && <span>{RUNTIME_LABEL[script.runtime] || script.runtime} · {script.filename}</span>}
                  </div>
                  {testResult.error && <div className="form-error">{testResult.error}</div>}
                  {testResult.ok && (
                    <>
                      <div className="io-label">输出（stdout 解析出的 JSON）</div>
                      <JsonBlock data={testResult.output} maxHeight={220} />
                      {testResult.stderr && (
                        <>
                          <div className="io-label">stderr</div>
                          <pre className="script-test-raw">{testResult.stderr}</pre>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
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
  const [maxBytes, setMaxBytes] = useState(DEFAULT_SCRIPT_LIMIT)
  const [loading, setLoading] = useState(true)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [focusTest, setFocusTest] = useState(false)

  const openEditor = (id, test = false) => {
    setFocusTest(test)
    setEditingId(id)
  }

  const closeEditor = () => {
    setEditingId(null)
    setFocusTest(false)
  }

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [res, settings] = await Promise.all([api('/scripts'), api('/settings').catch(() => null)])
      setScripts(res.scripts || [])
      if (settings && Number.isFinite(settings.script_max_bytes)) setMaxBytes(settings.script_max_bytes)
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
        desc="上传 Python / Node.js 脚本，在工作流里用“运行脚本”节点定时执行或按接口返回结果执行，再把脚本返回的 JSON 拼进消息推送；上传/保存后可在脚本库里直接填参数测试。"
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
          <b>脚本约定：</b>stdin 传入 JSON 参数 → stdout 输出 JSON；默认超时 30 秒（节点里可调 1–300 秒）。只允许 <code>.py</code> 与 <code>.js</code>，单文件 ≤ {fmtLimit(maxBytes)}（可在「系统设置 → 脚本上传上限」调整），不支持在线安装 pip / npm 依赖。首版使用系统 Python 与 PATH 里的 node。
          <b> 上传或保存后点脚本卡片上的「测试」</b>，添加参数就能试跑，不用建工作流。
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
                <button type="button" className="btn btn-primary btn-sm" onClick={() => openEditor(s.id, true)}>
                  <FlaskConical size={14} /> 测试
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEditor(s.id, false)}>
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
        maxBytes={maxBytes}
        onUploaded={(s) => {
          load(true)
          openEditor(s.id, true)
        }}
      />
      <EditDrawer
        scriptId={editingId}
        autoFocusTest={focusTest}
        onClose={closeEditor}
        onSaved={() => load(true)}
        onDeleted={() => load(true)}
      />
    </div>
  )
}
