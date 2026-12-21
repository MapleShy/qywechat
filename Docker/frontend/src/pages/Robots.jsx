import { useCallback, useEffect, useState } from 'react'
import {
  Bot,
  Info,
  Pencil,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react'
import { api, errText } from '../api'
import {
  ConfirmDialog,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Spinner,
  Toggle,
  useToast,
} from '../components/Ui.jsx'
import { fmtTime } from '../util'

const EMPTY_FORM = { name: '', webhook_url: '', note: '', enabled: true }

export default function Robots() {
  const [robots, setRobots] = useState([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState(null) // {mode:'add'|'edit', robot?}
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [testingId, setTestingId] = useState('')
  const [removing, setRemoving] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const toast = useToast()

  const load = useCallback(async () => {
    try {
      const res = await api('/robots')
      setRobots(res.robots || [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  const openAdd = () => {
    setForm(EMPTY_FORM)
    setFormError('')
    setModal({ mode: 'add' })
  }

  const openEdit = (robot) => {
    setForm({ name: robot.name, webhook_url: '', note: robot.note || '', enabled: robot.enabled })
    setFormError('')
    setModal({ mode: 'edit', robot })
  }

  const submit = async (e) => {
    e.preventDefault()
    setFormError('')
    if (!form.name.trim()) return setFormError('请填写机器人名称')
    if (modal.mode === 'add' && !form.webhook_url.trim()) return setFormError('请粘贴群机器人的 Webhook 地址')
    setSaving(true)
    try {
      if (modal.mode === 'add') {
        await api('/robots', { method: 'POST', body: form })
        toast('群机器人已添加')
      } else {
        await api(`/robots/${modal.robot.id}`, { method: 'PUT', body: form })
        toast('群机器人已更新')
      }
      setModal(null)
      await load()
    } catch (err) {
      setFormError(errText(err))
    } finally {
      setSaving(false)
    }
  }

  const test = async (robot) => {
    setTestingId(robot.id)
    try {
      const res = await api(`/robots/${robot.id}/test`, { method: 'POST' })
      if (res.ok) toast(`测试消息已发到「${robot.name}」，请到企微群里确认`, 'success')
      else toast(res.error || '发送失败', 'error', '测试未通过')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setTestingId('')
    }
  }

  const doDelete = async () => {
    setDeleting(true)
    try {
      await api(`/robots/${removing.id}`, { method: 'DELETE' })
      toast('群机器人已删除')
      setRemoving(null)
      await load()
    } catch (e) {
      toast(errText(e), 'error', '无法删除')
      setRemoving(null)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="群机器人"
        desc="每个机器人对应一个企微内部群。添加 Webhook 后，手动发送、工作流与定时任务都从这里选择目标群。"
        icon={Bot}
        actions={
          <button className="btn btn-primary" onClick={openAdd}>
            <Plus size={15} /> 添加群机器人
          </button>
        }
      />

      <div className="callout">
        <Info size={17} />
        <div>
          <b>怎么拿 Webhook：</b>企微内部群聊 → 右上角「…」→ <b>消息推送</b>（旧版叫群机器人）→ 添加 → 复制 Webhook 地址。
          仅支持内部群；每个机器人限 <b>20 条/分钟</b>，超出的消息会在本服务里排队等待，不会直接丢弃。
        </div>
      </div>

      {loading ? (
        <LoadingBlock text="正在读取机器人…" />
      ) : robots.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Bot}
            title="还没有群机器人"
            desc="先在企微内部群里创建一个「消息推送」，把 Webhook 地址粘进来。建议先点“发送测试”确认能收到消息。"
            action={<button className="btn btn-primary" onClick={openAdd}><Plus size={15} /> 添加第一个群机器人</button>}
          />
        </div>
      ) : (
        <div className="robot-grid">
          {robots.map((r) => (
            <div className={`card robot-card ${r.enabled ? '' : 'is-disabled'}`} key={r.id}>
              <div className="robot-head">
                <div className="robot-avatar"><Bot size={20} /></div>
                <div className="robot-title-wrap">
                  <div className="robot-name">{r.name}</div>
                  <div className="robot-state">
                    <span className={`dot ${r.enabled ? 'dot-on' : 'dot-off'}`} />
                    {r.enabled ? '已启用' : '已停用'}
                  </div>
                </div>
                <div className="robot-actions">
                  <button className="btn btn-ghost btn-sm" onClick={() => test(r)} disabled={testingId === r.id || !r.enabled}>
                    {testingId === r.id ? <Spinner size={13} /> : <Send size={13} />}
                    发送测试
                  </button>
                  <button className="icon-btn" title="编辑" onClick={() => openEdit(r)}><Pencil size={15} /></button>
                  <button className="icon-btn icon-btn-danger" title="删除" onClick={() => setRemoving(r)}><Trash2 size={15} /></button>
                </div>
              </div>
              {r.note && <div className="robot-note">{r.note}</div>}
              <div className="robot-webhook">
                <span className="webhook-label">Webhook</span>
                <code>{r.webhook_masked}</code>
              </div>
              <div className="robot-foot">
                <span><ShieldAlert size={12} /> key 已加密，页面只显示末 4 位</span>
                <span>更新于 {fmtTime(r.updated_at)}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={!!modal}
        onClose={saving ? undefined : () => setModal(null)}
        title={modal?.mode === 'add' ? '添加群机器人' : '编辑群机器人'}
        subtitle={modal?.mode === 'add' ? '把企微群里的「消息推送」Webhook 粘贴到下面。' : 'Webhook 留空表示保持原地址不变。'}
        width={560}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setModal(null)} disabled={saving}>取消</button>
            <button type="submit" form="robot-form" className="btn btn-primary" disabled={saving}>
              {saving && <Spinner size={14} />}
              {modal?.mode === 'add' ? '保存并添加' : '保存修改'}
            </button>
          </>
        }
      >
        <form id="robot-form" className="form-stack" onSubmit={submit}>
          <Field label="名称" required hint="给自己看的，比如“运维告警群”“家庭提醒群”。">
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：运维告警群" maxLength={60} autoFocus />
          </Field>
          <Field
            label="Webhook 地址"
            required={modal?.mode === 'add'}
            hint={modal?.mode === 'edit' ? `当前：${modal.robot.webhook_masked}。不修改请留空。` : '形如 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...，只保存在服务端并加密。'}
          >
            <input
              className="input mono"
              value={form.webhook_url}
              onChange={(e) => setForm({ ...form, webhook_url: e.target.value })}
              placeholder={modal?.mode === 'edit' ? '留空保持原 Webhook' : 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Field label="备注" hint="可选，比如这个群主要收哪类提醒。">
            <input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="可选" maxLength={300} />
          </Field>
          <div className="toggle-line">
            <Toggle checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} label="启用这个机器人" hint="停用后，手动发送与工作流都不能选择它。" />
          </div>
          {formError && <div className="form-error">{formError}</div>}
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removing}
        title="删除群机器人"
        message={removing ? `确定删除「${removing.name}」吗？如果它正被工作流引用，需要先从工作流里移除。` : ''}
        confirmText="删除"
        danger
        loading={deleting}
        onCancel={() => setRemoving(null)}
        onConfirm={doDelete}
      />
    </div>
  )
}
