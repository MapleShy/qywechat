import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CircleAlert,
  History,
  Play,
  Save,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { api, errText } from '../api'
import {
  Drawer,
  Field,
  LoadingBlock,
  Modal,
  Spinner,
  StatusBadge,
  Toggle,
  useToast,
} from '../components/Ui.jsx'
import NodePanel, { nodeSummary, sourceHandles } from '../components/NodePanel.jsx'
import { RunDetailPanel } from '../components/RunDetail.jsx'
import { NODE_ICONS } from '../components/icons.jsx'
import { NODE_PALETTE_GROUPS, NODE_TYPES } from '../constants'
import { fmtTime, prettyCron, uid } from '../util'

// ---------------------------------------------------------------------------
// Custom node
// ---------------------------------------------------------------------------
const WorkflowNode = memo(function WorkflowNode({ data, selected }) {
  const node = data.node
  const meta = NODE_TYPES[node.type] || {}
  const Icon = NODE_ICONS[node.type] || Zap
  const handles = sourceHandles(node)
  return (
    <div className={`wf-node wf-node-${node.type} ${selected ? 'is-selected' : ''}`}>
      {node.type !== 'trigger' && (
        <Handle type="target" position={Position.Left} id="in" className="wf-handle wf-handle-in" />
      )}
      <div className="wf-node-head">
        <span className="wf-node-icon" style={{ background: meta.color || '#5b8cff' }}>
          <Icon size={14} />
        </span>
        <span className="wf-node-name">{node.name || meta.label}</span>
      </div>
      <div className="wf-node-meta">
        <span className="wf-node-type">{meta.label}</span>
        <code className="wf-node-key">{node.key}</code>
      </div>
      {data.subtitle && <div className="wf-node-sub">{data.subtitle}</div>}
      {handles.length > 0 && (
        <div className="wf-node-ports">
          {handles.map((h) => (
            <div className="wf-port" key={h.id}>
              <span className={`wf-port-label ${h.id === 'out' ? 'is-plain' : ''}`}>{h.label || '下一步'}</span>
              <Handle type="source" position={Position.Right} id={h.id} className="wf-handle wf-handle-out" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
})

const nodeTypes = { wf: WorkflowNode }

const DEFAULT_EDGE_OPTIONS = {
  type: 'smoothstep',
  markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#6f8fd8' },
  style: { stroke: '#6f8fd8', strokeWidth: 1.8 },
}

// ---------------------------------------------------------------------------
// Help panel (shown when no node is selected)
// ---------------------------------------------------------------------------
function HelpPanel() {
  const refs = [
    ['{{ trigger.xxx }} / {{ inputs.xxx }}', '触发器的输入变量（手动运行填写，定时触发用默认值）'],
    ['{{ vars.xxx }}', '“设置变量”节点保存的变量'],
    ['{{ nodes.别名.output... }}', '任意上游节点的输出，如 {{ nodes.http_1.output.body.temp }}'],
    ['{{ secrets.XXX }}', '系统设置里保存的密钥（日志中自动脱敏）'],
    ['{{ item }} / {{ index }}', '循环体内的当前元素与序号（可自定义变量名）'],
    ['{{ loop.index }} / {{ loop.item }}', '最近一层循环的序号与元素'],
    ['{{ now }}', '当前时间（ISO 字符串）'],
  ]
  return (
    <div className="help-panel">
      <div className="help-title">画布使用说明</div>
      <ol className="help-steps">
        <li>从左侧节点库<b>点击或拖入</b>节点到画布，拖动节点标题调整位置。</li>
        <li>从节点右侧的<b>出口圆点</b>拖线到目标节点左侧的入口圆点；每个出口只能连一条线。</li>
        <li>点击节点在右侧面板编辑属性；选中后按 <kbd>Delete</kbd> 或点面板底部按钮删除。</li>
        <li>“循环开始”的 <b>循环体</b> 出口连到循环体第一个节点，循环体末端放“循环结束”节点；“完成”出口连循环之后的节点。</li>
        <li>改完后点右上角<b>保存</b>，校验通过后定时与运行才生效；节点面板底部可做“单节点测试”。</li>
      </ol>
      <div className="help-title">变量与引用速查</div>
      <div className="ref-table">
        {refs.map(([code, desc]) => (
          <div className="ref-row" key={code}>
            <code>{code}</code>
            <span>{desc}</span>
          </div>
        ))}
      </div>
      <div className="help-title">常用写法示例</div>
      <div className="help-codes">
        <div><b>条件判断：</b>左值 <code>{'{{ nodes.http_1.output.body.code }}'}</code>，操作符“等于”，右值 <code>0</code></div>
        <div><b>多分支：</b>先调 A 接口，按返回字段进入 B 或 C 分支，分别调用不同接口后再发送不同消息</div>
        <div><b>循环发送：</b>HTTP 返回数组 → 循环开始遍历 <code>{'{{ nodes.http_1.output.body.list }}'}</code> → 拼接文本 <code>{'第{{ index }}条：{{ item.name }}'}</code> → 发送消息/循环结束收集</div>
      </div>
      <div className="help-foot">
        <Sparkles size={14} /> 消息的排版与类型组合请到“消息工坊”做成消息包，这里只需选择消息包并绑定变量。
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------
function Editor() {
  const { workflowId } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const rf = useReactFlow()
  const wrapperRef = useRef(null)

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [meta, setMeta] = useState(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [rfNodes, setRfNodes] = useState([])
  const [rfEdges, setRfEdges] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [errors, setErrors] = useState([])

  const [robots, setRobots] = useState([])
  const [packs, setPacks] = useState([])
  const [scripts, setScripts] = useState([])
  const [packMap, setPackMap] = useState({})

  const [runOpen, setRunOpen] = useState(false)
  const [runValues, setRunValues] = useState({})
  const [runError, setRunError] = useState('')
  const [startingRun, setStartingRun] = useState(false)
  const [runId, setRunId] = useState(null)
  const [run, setRun] = useState(null)
  const [runDrawerOpen, setRunDrawerOpen] = useState(false)

  const rfNodesRef = useRef(rfNodes)
  rfNodesRef.current = rfNodes
  const rfEdgesRef = useRef(rfEdges)
  rfEdgesRef.current = rfEdges
  // useReactFlow() 返回的对象可能随 store 变化而更新，放进 ref 避免触发加载 effect 重跑
  const rfRef = useRef(rf)
  rfRef.current = rf

  const applyWorkflow = useCallback((wf, resetCanvas) => {
    setMeta({
      id: wf.id,
      name: wf.name,
      enabled: wf.enabled,
      schedule: wf.schedule,
      last_run: wf.last_run,
      running: wf.running,
      updated_at: wf.updated_at,
    })
    if (!resetCanvas) return
    setName(wf.name || '')
    setDescription(wf.description || '')
    const nodes = wf.definition?.nodes || []
    const edges = wf.definition?.edges || []
    setRfNodes(
      nodes.map((n) => ({
        id: n.id,
        type: 'wf',
        position: { x: Number(n.x) || 0, y: Number(n.y) || 0 },
        data: { node: { ...n, config: n.config || {} } },
      })),
    )
    setRfEdges(
      edges.map((e) => ({
        id: e.id,
        source: e.source,
        sourceHandle: e.sourceHandle || 'out',
        target: e.target,
        targetHandle: 'in',
      })),
    )
    setSelectedId(null)
    setDirty(false)
    setErrors([])
  }, [])

  // initial load
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError('')
    setRunId(null)
    setRun(null)
    setRunDrawerOpen(false)
    setRunOpen(false)
    Promise.all([api(`/workflows/${workflowId}`), api('/robots'), api('/message-packs'), api('/scripts')])
      .then(([wfRes, rRes, pRes, sRes]) => {
        if (cancelled) return
        setRobots(rRes.robots || [])
        setPacks(pRes.packs || [])
        setScripts(sRes.scripts || [])
        setPackMap({})
        applyWorkflow(wfRes.workflow, true)
        setTimeout(() => {
          if (!cancelled) rfRef.current.fitView({ padding: 0.22, duration: 200, maxZoom: 1.05, minZoom: 0.55 })
        }, 90)
      })
      .catch((e) => {
        if (!cancelled) setLoadError(errText(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [workflowId, applyWorkflow])

  // warn on leaving with unsaved changes
  useEffect(() => {
    if (!dirty) return undefined
    const handler = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

  // poll run progress
  useEffect(() => {
    if (!runId) return undefined
    let stopped = false
    let timer = null
    const tick = async () => {
      try {
        const res = await api(`/runs/${runId}`)
        if (stopped) return
        setRun(res.run)
        if (res.run.status === 'running') {
          timer = setTimeout(tick, 900)
        } else {
          try {
            const wfRes = await api(`/workflows/${workflowId}`)
            if (!stopped) applyWorkflow(wfRes.workflow, false)
          } catch {
            /* ignore meta refresh failure */
          }
        }
      } catch {
        if (!stopped) timer = setTimeout(tick, 1500)
      }
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [runId, workflowId, applyWorkflow])

  const loadPackDetail = useCallback(async (id) => {
    if (!id) return
    try {
      const res = await api(`/message-packs/${id}`)
      setPackMap((m) => ({ ...m, [id]: res.pack }))
    } catch {
      // keep undefined; the form shows "消息包不存在"
    }
  }, [])

  const displayNodes = useMemo(() => {
    const lookups = { robots, packs, scripts }
    return rfNodes.map((n) => ({ ...n, data: { ...n.data, subtitle: nodeSummary(n.data.node, lookups) } }))
  }, [rfNodes, robots, packs, scripts])

  const displayEdges = useMemo(() => {
    const byId = Object.fromEntries(rfNodes.map((n) => [n.id, n.data.node]))
    return rfEdges.map((e) => {
      const src = byId[e.source]
      const h = sourceHandles(src).find((x) => x.id === (e.sourceHandle || 'out'))
      const label = h && h.id !== 'out' ? h.label : ''
      return {
        ...e,
        type: 'smoothstep',
        label,
        labelStyle: { fill: '#c3d3f0', fontSize: 11, fontWeight: 600 },
        labelBgStyle: { fill: '#141d2e', fillOpacity: 0.96 },
        labelBgPadding: [6, 3],
        labelBgBorderRadius: 6,
      }
    })
  }, [rfEdges, rfNodes])

  const selectedRf = useMemo(() => rfNodes.find((n) => n.id === selectedId) || null, [rfNodes, selectedId])
  const selectedNode = selectedRf?.data.node || null
  const triggerNode = useMemo(() => rfNodes.find((n) => n.data.node.type === 'trigger')?.data.node || null, [rfNodes])

  // ---- canvas handlers ----------------------------------------------------
  const patchNode = useCallback((id, patch) => {
    setRfNodes((nds) =>
      nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, node: { ...n.data.node, ...patch } } } : n)),
    )
    setDirty(true)
    setErrors((list) => (list.length ? [] : list))
  }, [])

  const removeNode = useCallback((id) => {
    const target = rfNodesRef.current.find((n) => n.id === id)
    if (!target || target.data.node.type === 'trigger') return
    setRfNodes((nds) => nds.filter((n) => n.id !== id))
    setRfEdges((es) => es.filter((e) => e.source !== id && e.target !== id))
    setSelectedId((cur) => (cur === id ? null : cur))
    setDirty(true)
  }, [])

  const handleNodesChange = useCallback(
    (changes) => {
      const removals = changes.filter((c) => c.type === 'remove')
      const rest = changes.filter((c) => c.type !== 'remove')
      if (rest.length) setRfNodes((nds) => applyNodeChanges(rest, nds))
      if (changes.some((c) => c.type === 'position' && c.dragging)) setDirty(true)
      if (!removals.length) return
      const removable = new Set()
      let blocked = ''
      for (const c of removals) {
        const n = rfNodesRef.current.find((x) => x.id === c.id)
        if (!n) continue
        if (n.data.node.type === 'trigger') blocked = n.data.node.name || '触发器'
        else removable.add(c.id)
      }
      if (blocked) toast(`「${blocked}」是流程入口，不能删除`, 'error')
      if (removable.size) {
        setRfNodes((nds) => nds.filter((n) => !removable.has(n.id)))
        setRfEdges((es) => es.filter((e) => !removable.has(e.source) && !removable.has(e.target)))
        setSelectedId((cur) => (cur && removable.has(cur) ? null : cur))
        setDirty(true)
      }
    },
    [toast],
  )

  const handleEdgesChange = useCallback((changes) => {
    if (changes.some((c) => c.type === 'remove')) setDirty(true)
    setRfEdges((es) => applyEdgeChanges(changes, es))
  }, [])

  const handleConnect = useCallback(
    (conn) => {
      if (!conn.source || !conn.target) return
      if (conn.source === conn.target) {
        toast('节点不能连接到自身', 'error')
        return
      }
      const target = rfNodesRef.current.find((n) => n.id === conn.target)
      if (!target || target.data.node.type === 'trigger') {
        toast('不能把连线接到触发器上', 'error')
        return
      }
      const sourceHandle = conn.sourceHandle || 'out'
      setRfEdges((es) => {
        const idx = es.findIndex((e) => e.source === conn.source && (e.sourceHandle || 'out') === sourceHandle)
        const next = { id: idx >= 0 ? es[idx].id : uid('e'), source: conn.source, sourceHandle, target: conn.target, targetHandle: 'in' }
        if (idx >= 0) {
          const copy = [...es]
          copy[idx] = next
          return copy
        }
        return [...es, next]
      })
      setDirty(true)
    },
    [toast],
  )

  const addNodeAt = useCallback(
    (type, position) => {
      const def = NODE_TYPES[type]
      if (!def) return
      const current = rfNodesRef.current
      if (current.length >= 120) {
        toast('节点数量不能超过 120 个', 'error')
        return
      }
      if (type === 'trigger' && current.some((n) => n.data.node.type === 'trigger')) {
        toast('流程只能有一个触发器节点', 'error')
        return
      }
      const keys = new Set(current.map((n) => n.data.node.key))
      let k = 1
      while (keys.has(`${def.prefix}_${k}`)) k += 1
      const ids = new Set(current.map((n) => n.id))
      let s = 1
      while (ids.has(`node_${def.prefix}_${s}`)) s += 1
      const node = {
        id: `node_${def.prefix}_${s}`,
        key: `${def.prefix}_${k}`,
        type,
        name: def.defaultName,
        config: def.defaultConfig(),
      }
      let pos = position
      if (!pos) {
        const rect = wrapperRef.current?.getBoundingClientRect()
        if (rect) {
          const center = rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
          const jitter = (current.length % 5) * 26 - 52
          pos = { x: center.x - 105 + jitter, y: center.y - 50 + jitter }
        } else {
          pos = { x: 160 + (current.length % 4) * 40, y: 120 + (current.length % 4) * 40 }
        }
      }
      setRfNodes((nds) => [
        ...nds,
        { id: node.id, type: 'wf', position: { x: Math.round(pos.x), y: Math.round(pos.y) }, data: { node } },
      ])
      setSelectedId(node.id)
      setDirty(true)
      setErrors((list) => (list.length ? [] : list))
    },
    [rf, toast],
  )

  const onDragStart = (e, type) => {
    e.dataTransfer.setData('application/wf-node', type)
    e.dataTransfer.effectAllowed = 'move'
  }
  const onDragOver = (e) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }
  const onDrop = (e) => {
    e.preventDefault()
    const type = e.dataTransfer.getData('application/wf-node')
    if (!type) return
    const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    addNodeAt(type, { x: pos.x - 105, y: pos.y - 30 })
  }

  const removeOutgoingEdges = useCallback((sourceId, sourceHandle) => {
    setRfEdges((es) => es.filter((e) => !(e.source === sourceId && (e.sourceHandle || 'out') === sourceHandle)))
  }, [])

  // ---- meta actions -------------------------------------------------------
  const save = async () => {
    if (!name.trim()) {
      toast('请填写工作流名称', 'error')
      return
    }
    setSaving(true)
    setErrors([])
    try {
      const definition = {
        version: 1,
        nodes: rfNodesRef.current.map((n) => {
          const nd = n.data.node
          return {
            id: nd.id,
            key: nd.key,
            type: nd.type,
            name: nd.name,
            x: Math.round(n.position.x),
            y: Math.round(n.position.y),
            config: nd.config || {},
          }
        }),
        edges: rfEdgesRef.current.map((e) => ({
          id: e.id,
          source: e.source,
          sourceHandle: e.sourceHandle || 'out',
          target: e.target,
          targetHandle: 'in',
        })),
      }
      const res = await api(`/workflows/${workflowId}`, { method: 'PUT', body: { name: name.trim(), description, definition } })
      applyWorkflow(res.workflow, false)
      setDirty(false)
      toast('工作流已保存')
      if (res.workflow.schedule?.enabled && res.workflow.schedule?.next_run_at) {
        toast(`下次定时执行：${fmtTime(res.workflow.schedule.next_run_at, true)}`, 'info', '定时已生效')
      }
    } catch (e) {
      const list = e?.data?.detail?.errors
      if (Array.isArray(list) && list.length) {
        setErrors(list)
        toast(`校验未通过，共 ${list.length} 项问题`, 'error', '保存失败')
      } else {
        toast(errText(e), 'error', '保存失败')
      }
    } finally {
      setSaving(false)
    }
  }

  const toggleEnabled = async () => {
    if (!meta) return
    setToggling(true)
    try {
      const res = await api(`/workflows/${workflowId}`, { method: 'PATCH', body: { enabled: !meta.enabled } })
      applyWorkflow(res.workflow, false)
      toast(res.workflow.enabled ? '工作流已启用' : '工作流已停用')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setToggling(false)
    }
  }

  const openRun = () => {
    const inputs = triggerNode?.config?.inputs || []
    const init = {}
    for (const inp of inputs) if (inp.key) init[inp.key] = inp.default ?? ''
    setRunValues(init)
    setRunError('')
    setRunOpen(true)
  }

  const submitRun = async () => {
    setRunError('')
    const inputs = triggerNode?.config?.inputs || []
    const missing = inputs.filter((inp) => inp.required && !String(runValues[inp.key] ?? '').trim())
    if (missing.length) {
      setRunError(`请填写必填输入：${missing.map((m) => m.label || m.key).join('、')}`)
      return
    }
    setStartingRun(true)
    try {
      const res = await api(`/workflows/${workflowId}/run`, { method: 'POST', body: { inputs: runValues } })
      setRunOpen(false)
      setRun(null)
      setRunId(res.run_id)
      setRunDrawerOpen(true)
      toast('已开始运行')
    } catch (e) {
      setRunError(errText(e))
    } finally {
      setStartingRun(false)
    }
  }

  // ---- render -------------------------------------------------------------
  if (loading) {
    return (
      <div className="editor-page">
        <div className="card editor-loading">
          <LoadingBlock text="正在读取工作流与画布…" />
        </div>
      </div>
    )
  }
  if (loadError || !meta) {
    return (
      <div className="editor-page">
        <div className="card editor-loading">
          <CircleAlert size={22} />
          <div className="form-error">{loadError || '工作流不存在'}</div>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/workflows')}>返回工作流列表</button>
        </div>
      </div>
    )
  }

  const sched = meta.schedule || {}
  const last = meta.last_run
  const hasTrigger = rfNodes.some((n) => n.data.node.type === 'trigger')
  const isRunning = run?.status === 'running' || !!meta.running
  const runInputs = triggerNode?.config?.inputs || []

  return (
    <div className="editor-page">
      {/* ------------------------------ top bar ------------------------------ */}
      <div className="card editor-topbar">
        <div className="editor-topbar-row">
          <button type="button" className="icon-btn" title="返回工作流列表" onClick={() => navigate('/workflows')}>
            <ArrowLeft size={17} />
          </button>
          <input
            className="input editor-name-input"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setDirty(true)
            }}
            maxLength={80}
            placeholder="工作流名称"
          />
          <span className={`badge ${meta.enabled ? 'badge-ok' : 'badge-off'}`}>{meta.enabled ? '已启用' : '已停用'}</span>
          {dirty && <span className="badge badge-warn">未保存</span>}
          {isRunning && (
            <span className="badge badge-running">
              <Spinner size={11} /> 运行中
            </span>
          )}
          <div className="editor-topbar-right">
            <Toggle checked={!!meta.enabled} onChange={toggleEnabled} disabled={toggling} label="启用" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/logs?workflow=${workflowId}`)}>
              <History size={15} /> 日志
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={openRun} disabled={startingRun || isRunning}>
              <Play size={15} /> 运行
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
              {saving ? <Spinner size={14} /> : <Save size={15} />} 保存
            </button>
          </div>
        </div>
        <div className="editor-infobar">
          <input
            className="input input-sm editor-desc-input"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value)
              setDirty(true)
            }}
            maxLength={500}
            placeholder="工作流说明（可选）"
          />
          {sched.enabled ? (
            <span className="infobar-chip">
              <b>定时：</b>
              {prettyCron(sched.cron) || '未设置'} · {sched.timezone}
              {sched.next_run_at ? ` · 下次 ${fmtTime(sched.next_run_at, true)}` : ' · 尚未排期（请保存）'}
            </span>
          ) : (
            <span className="infobar-chip">手动运行（未开启定时）</span>
          )}
          {last && (
            <span className="infobar-chip infobar-last">
              上次运行 <StatusBadge status={last.status} />
              <span className="infobar-time">{fmtTime(last.started_at)}</span>
            </span>
          )}
        </div>
      </div>

      {/* ------------------------------ shell ------------------------------- */}
      <div className="editor-shell">
        <aside className="card editor-palette">
          <div className="palette-title">节点库</div>
          {NODE_PALETTE_GROUPS.map((g) => (
            <div className="palette-group" key={g.title}>
              <div className="palette-group-title">{g.title}</div>
              {g.types.map((t) => {
                const def = NODE_TYPES[t]
                const Icon = NODE_ICONS[t] || Zap
                const disabled = t === 'trigger' && hasTrigger
                return (
                  <button
                    type="button"
                    key={t}
                    className={`palette-item ${disabled ? 'is-disabled' : ''}`}
                    draggable={!disabled}
                    onDragStart={(e) => onDragStart(e, t)}
                    onClick={() => addNodeAt(t)}
                    disabled={disabled}
                    title={disabled ? '流程只能有一个触发器' : `${def.desc}（点击添加或拖到画布）`}
                  >
                    <span className="palette-icon" style={{ background: def.color }}>
                      <Icon size={13} />
                    </span>
                    <span className="palette-text">
                      <b>{def.label}</b>
                      <i>{def.desc}</i>
                    </span>
                  </button>
                )
              })}
            </div>
          ))}
          <div className="palette-tip">点击添加或拖到画布；从出口圆点拖线到目标节点即可连接。</div>
        </aside>

        <div className="editor-canvas" ref={wrapperRef} onDragOver={onDragOver} onDrop={onDrop}>
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onNodeClick={(_, n) => setSelectedId(n.id)}
            onPaneClick={() => setSelectedId(null)}
            nodeTypes={nodeTypes}
            defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
            minZoom={0.25}
            maxZoom={1.8}
            deleteKeyCode={['Backspace', 'Delete']}
            proOptions={{ hideAttribution: true }}
            colorMode="dark"
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#26344d" />
            <Controls showInteractive={false} position="bottom-left" />
            <MiniMap
              pannable
              zoomable
              position="bottom-right"
              nodeColor={(n) => NODE_TYPES[n.data?.node?.type]?.color || '#5b8cff'}
              nodeStrokeWidth={0}
              maskColor="rgba(8, 12, 20, 0.72)"
              style={{ background: '#0d1320', border: '1px solid #22304a', borderRadius: 10 }}
            />
          </ReactFlow>

          {rfNodes.length <= 1 && (
            <div className="canvas-hint">
              <Sparkles size={15} /> 从左侧节点库添加节点，并从触发器右侧圆点拖线连接
            </div>
          )}

          {errors.length > 0 && (
            <div className="editor-errors">
              <div className="editor-errors-head">
                <CircleAlert size={15} />
                <b>校验未通过（{errors.length} 项）</b>
                <button type="button" className="icon-btn" onClick={() => setErrors([])} title="关闭">
                  <X size={14} />
                </button>
              </div>
              <ul>
                {errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <aside className="card editor-panel">
          {selectedNode ? (
            <NodePanel
              node={selectedNode}
              workflowId={workflowId}
              onChange={(patch) => patchNode(selectedNode.id, patch)}
              onDelete={() => removeNode(selectedNode.id)}
              onRemoveEdge={(handle) => removeOutgoingEdges(selectedNode.id, handle)}
              robots={robots}
              packs={packs}
              scripts={scripts}
              packDetail={selectedNode.type === 'send_message' ? packMap[selectedNode.config?.pack_id] : null}
              loadPackDetail={loadPackDetail}
              onOpenStudio={() => navigate('/studio')}
              onOpenScripts={() => navigate('/scripts')}
              onOpenRobots={() => navigate('/robots')}
            />
          ) : (
            <HelpPanel />
          )}
        </aside>
      </div>

      {/* ------------------------------ run modal --------------------------- */}
      <Modal
        open={runOpen}
        onClose={startingRun ? undefined : () => setRunOpen(false)}
        title={`手动运行 · ${name || '工作流'}`}
        subtitle="运行的是已保存的版本；会真实执行接口、脚本并推送消息，记录写入运行日志。"
        width={520}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRunOpen(false)} disabled={startingRun}>取消</button>
            <button type="button" className="btn btn-primary" onClick={submitRun} disabled={startingRun}>
              {startingRun ? <Spinner size={14} /> : <Play size={15} />} 开始运行
            </button>
          </>
        }
      >
        <div className="form-stack">
          {dirty && (
            <div className="callout callout-sm callout-warn">
              <CircleAlert size={15} />
              <div>画布有<b>未保存的修改</b>，本次运行不会包含它们。请先关闭弹窗并保存，再运行。</div>
            </div>
          )}
          {runInputs.length === 0 ? (
            <div className="callout callout-sm">
              <Sparkles size={15} />
              <div>触发器没有定义输入变量，直接开始运行即可。运行进度会显示在右侧抽屉中。</div>
            </div>
          ) : (
            runInputs.map((inp) => (
              <Field
                key={inp.key}
                label={`${inp.label || inp.key}${inp.required ? '（必填）' : ''}`}
                hint={`在流程里用 {{ trigger.${inp.key} }} 或 {{ inputs.${inp.key} }} 引用`}
              >
                <input
                  className="input"
                  value={runValues[inp.key] ?? ''}
                  onChange={(e) => setRunValues((v) => ({ ...v, [inp.key]: e.target.value }))}
                  placeholder={inp.default ? `默认：${inp.default}` : '填写本次运行的输入值'}
                  autoFocus
                />
              </Field>
            ))
          )}
          {runError && <div className="form-error">{runError}</div>}
        </div>
      </Modal>

      {/* ------------------------------ run drawer -------------------------- */}
      <Drawer
        open={runDrawerOpen}
        onClose={() => setRunDrawerOpen(false)}
        title="运行进度"
        subtitle={run ? `运行 ID：${run.id}` : '正在创建运行记录…'}
        width={600}
        footer={
          <button type="button" className="btn btn-ghost" onClick={() => setRunDrawerOpen(false)}>关闭</button>
        }
      >
        {!run ? (
          <LoadingBlock text="等待运行记录…" />
        ) : (
          <RunDetailPanel run={run} />
        )}
      </Drawer>
    </div>
  )
}

export default function WorkflowEditor() {
  return (
    <ReactFlowProvider>
      <Editor />
    </ReactFlowProvider>
  )
}
