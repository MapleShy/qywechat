import { useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Mic,
  Trash2,
  UploadCloud,
  XCircle,
} from 'lucide-react'
import { api, apiUrl, errText } from '../api'
import { ByteCounter, Field, Spinner, useToast } from './Ui.jsx'
import { fmtBytes } from '../util'

function CommaListInput({ value, onChange, placeholder }) {
  const text = Array.isArray(value) ? value.join(', ') : ''
  return (
    <input
      className="input"
      value={text}
      onChange={(e) => onChange(e.target.value.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean))}
      placeholder={placeholder}
    />
  )
}

function MediaPicker({ kind, config, onChange }) {
  const inputRef = useRef(null)
  const [uploading, setUploading] = useState(false)
  const toast = useToast()
  const isImage = kind === 'image'
  const isVoice = kind === 'voice'
  const accept = isImage ? '.jpg,.jpeg,.png,image/jpeg,image/png' : isVoice ? '.amr,audio/amr' : undefined
  const hint = isImage
    ? 'JPG / PNG，≤ 2MB；发送时会转成 base64 + md5。'
    : isVoice
      ? '仅 AMR 格式，≤ 2MB、播放长度 ≤ 60 秒；发送时通过 upload_media 换取 media_id。'
      : '5 字节–20MB；发送时先 upload_media 换取 media_id，再发 file 消息。'

  const upload = async (file) => {
    if (!file) return
    const form = new FormData()
    form.append('kind', kind)
    form.append('file', file)
    setUploading(true)
    try {
      const res = await api('/media', { method: 'POST', form })
      onChange({ media_ref: res.media.id, media_name: res.media.filename })
      toast(`${res.media.filename} 上传成功`)
    } catch (e) {
      toast(errText(e), 'error', '上传失败')
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="media-picker">
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => upload(e.target.files?.[0])} />
      {config.media_ref ? (
        <div className="media-selected">
          <div className="media-preview">
            {isImage ? (
              <img src={apiUrl(`/media/${config.media_ref}`)} alt={config.media_name || '图片预览'} />
            ) : (
              <span className="media-file-icon">{isVoice ? <Mic size={22} /> : <FileText size={22} />}</span>
            )}
          </div>
          <div className="media-info">
            <div className="media-name">{config.media_name || '已上传素材'}</div>
            <div className="media-id">素材 ID：{config.media_ref}</div>
            {isVoice && <audio controls src={apiUrl(`/media/${config.media_ref}`)} className="media-audio" />}
            <div className="media-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => inputRef.current?.click()} disabled={uploading}>
                {uploading ? <Spinner size={13} /> : <UploadCloud size={14} />} 更换
              </button>
              <button type="button" className="btn btn-ghost btn-sm btn-ghost-danger" onClick={() => onChange({ media_ref: '', media_name: '' })}>
                <Trash2 size={14} /> 移除
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button type="button" className="upload-drop" onClick={() => inputRef.current?.click()} disabled={uploading}>
          {uploading ? <Spinner size={20} /> : isImage ? <ImageIcon size={22} /> : isVoice ? <Mic size={22} /> : <UploadCloud size={22} />}
          <span className="upload-title">{uploading ? '上传中…' : isImage ? '点击上传图片' : isVoice ? '点击上传 AMR 语音' : '点击上传文件'}</span>
          <span className="upload-hint">{hint}</span>
        </button>
      )}
      {config.media_ref && <div className="field-hint">{hint}</div>}
    </div>
  )
}

const TEXT_NOTICE_SAMPLE = {
  card_type: 'text_notice',
  source: { desc: '企微提醒台', desc_color: 0 },
  main_title: { title: '提醒标题', desc: '标题辅助信息' },
  emphasis_content: { title: '100', desc: '关键数据' },
  sub_title_text: '这里是二级普通文本，可以放提醒详情，支持变量，例如 {{name}}。',
  horizontal_content_list: [{ keyname: '来源', value: '自动提醒' }],
  jump_list: [{ type: 1, url: 'https://example.com', title: '查看详情' }],
  card_action: { type: 1, url: 'https://example.com' },
}

const NEWS_NOTICE_SAMPLE = {
  card_type: 'news_notice',
  source: { desc: '企微提醒台', desc_color: 0 },
  main_title: { title: '图文展示卡片', desc: '标题辅助信息' },
  card_image: { url: 'https://example.com/cover.png', aspect_ratio: 1.8 },
  image_text_area: {
    type: 1,
    url: 'https://example.com',
    title: '左图右文标题',
    desc: '左图右文描述',
    image_url: 'https://example.com/cover.png',
  },
  vertical_content_list: [{ title: '二级内容', desc: '二级内容描述' }],
  card_action: { type: 1, url: 'https://example.com' },
}

function TemplateCardEditor({ config, onChange }) {
  const text = config.card_json || ''
  const parsed = useMemo(() => {
    if (!text.trim()) return { ok: false, error: 'JSON 不能为空' }
    try {
      const obj = JSON.parse(text)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: '根节点必须是 JSON 对象' }
      if (!['text_notice', 'news_notice'].includes(obj.card_type)) {
        return { ok: false, error: '群机器人仅支持 card_type 为 text_notice 或 news_notice' }
      }
      return { ok: true, obj }
    } catch (e) {
      return { ok: false, error: `JSON 解析失败：${e.message}` }
    }
  }, [text])

  const setSample = (sample) => onChange({ card_json: JSON.stringify(sample, null, 2) })

  return (
    <div className="form-stack">
      <div className="template-card-bar">
        <span className="field-label">模板卡片 JSON</span>
        <div className="template-card-actions">
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setSample(TEXT_NOTICE_SAMPLE)}>填入文本通知示例</button>
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setSample(NEWS_NOTICE_SAMPLE)}>填入图文展示示例</button>
        </div>
      </div>
      <textarea
        className="input textarea code-area"
        rows={13}
        value={text}
        onChange={(e) => onChange({ card_json: e.target.value })}
        placeholder="粘贴或填写 template_card 的 JSON（不需要外层 msgtype）"
        spellCheck={false}
      />
      {text.trim() !== '' && (
        <div className={`json-status ${parsed.ok ? 'ok' : 'bad'}`}>
          {parsed.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          {parsed.ok ? `JSON 合法 · card_type=${parsed.obj.card_type}` : parsed.error}
        </div>
      )}
      <div className="field-hint">
        群机器人仅支持 <code>text_notice</code> / <code>news_notice</code>；<code>button_interaction</code> 等交互卡片需要回调，群机器人不支持。
        字符串里可以使用消息包变量，例如 <code>{'{{name}}'}</code>。<code>card_action</code> 必填；<code>news_notice</code> 还需 <code>card_image.url</code>。
      </div>
    </div>
  )
}

export function emptyItemConfig(type) {
  if (type === 'text') return { content: '', mentioned_list: [], mentioned_mobile_list: [] }
  if (type === 'markdown' || type === 'markdown_v2') return { content: '' }
  if (type === 'image' || type === 'file' || type === 'voice') return { media_ref: '', media_name: '' }
  if (type === 'news') return { articles: [{ title: '', description: '', url: '', picurl: '' }] }
  if (type === 'template_card') return { card_json: '' }
  return {}
}

export default function MessageItemEditor({ item, onChange }) {
  const cfg = item.config || {}
  const type = item.type
  const patch = (p) => onChange({ ...cfg, ...p })

  if (type === 'text') {
    return (
      <div className="form-stack">
        <Field label="文本内容">
          <textarea className="input textarea" rows={4} value={cfg.content || ''} onChange={(e) => patch({ content: e.target.value })} placeholder="输入要发送的文本，可使用 {{变量名}}" />
          <div className="counter-row"><span className="field-hint">支持换行与 &lt;a&gt; 标签；用 &lt;@userid&gt; 可 @ 群成员</span><ByteCounter text={cfg.content || ''} limit={2048} /></div>
        </Field>
        <div className="grid-2">
          <Field label="提醒成员 userid" hint="逗号分隔；@all 表示提醒所有人">
            <CommaListInput value={cfg.mentioned_list} onChange={(v) => patch({ mentioned_list: v })} placeholder="zhangsan, lisi 或 @all" />
          </Field>
          <Field label="提醒成员手机号" hint="逗号分隔；拿不到 userid 时用手机号">
            <CommaListInput value={cfg.mentioned_mobile_list} onChange={(v) => patch({ mentioned_mobile_list: v })} placeholder="13800001111, @all" />
          </Field>
        </div>
      </div>
    )
  }

  if (type === 'markdown' || type === 'markdown_v2') {
    const isV2 = type === 'markdown_v2'
    return (
      <div className="form-stack">
        <Field label={isV2 ? 'Markdown V2 内容' : 'Markdown 内容'}>
          <textarea
            className="input textarea code-area"
            rows={7}
            value={cfg.content || ''}
            onChange={(e) => patch({ content: e.target.value })}
            placeholder={isV2 ? '# 标题\n**加粗** 与 *斜体*\n| 列1 | 列2 |\n| --- | --- |\n| 值 | 值 |' : '# 标题\n**加粗**，[链接](https://example.com)\n<font color="warning">重点</font>\n> 引用内容\n<@zhangsan>'}
          />
          <div className="counter-row"><span className="field-hint">{isV2 ? '支持标题、列表、引用、链接、图片 URL、代码块、表格；不支持 @ 与字体颜色，旧版客户端会显示为纯文本。' : '支持 1–6 级标题、加粗、链接、行内代码、引用、3 种内置颜色（info 绿 / comment 灰 / warning 橙红）与 <@userid>。'}</span><ByteCounter text={cfg.content || ''} limit={4096} /></div>
        </Field>
      </div>
    )
  }

  if (type === 'image' || type === 'file' || type === 'voice') {
    return (
      <div className="form-stack">
        <MediaPicker kind={type} config={cfg} onChange={onChange} />
      </div>
    )
  }

  if (type === 'news') {
    const articles = cfg.articles && cfg.articles.length ? cfg.articles : [{ title: '', description: '', url: '', picurl: '' }]
    const setArticle = (idx, key, val) => {
      const next = articles.map((a, i) => (i === idx ? { ...a, [key]: val } : a))
      patch({ articles: next })
    }
    return (
      <div className="form-stack">
        <div className="news-note field-hint">一个图文消息支持 1–8 篇文章；<code>url</code> 必填且为 http/https，<code>picurl</code> 可填公网图片链接。</div>
        {articles.map((a, idx) => (
          <div className="news-item" key={idx}>
            <div className="news-item-head">
              <span className="news-index">文章 {idx + 1}</span>
              <button
                type="button"
                className="icon-btn icon-btn-danger"
                disabled={articles.length <= 1}
                onClick={() => patch({ articles: articles.filter((_, i) => i !== idx) })}
                title={articles.length <= 1 ? '至少保留一篇' : '删除这篇'}
              >
                <Trash2 size={14} />
              </button>
            </div>
            <div className="grid-2">
              <Field label="标题" required>
                <input className="input" value={a.title || ''} onChange={(e) => setArticle(idx, 'title', e.target.value)} placeholder="文章标题（≤128 字节）" maxLength={128} />
              </Field>
              <Field label="跳转链接" required>
                <input className="input mono" value={a.url || ''} onChange={(e) => setArticle(idx, 'url', e.target.value)} placeholder="https://..." />
              </Field>
            </div>
            <Field label="描述">
              <input className="input" value={a.description || ''} onChange={(e) => setArticle(idx, 'description', e.target.value)} placeholder="文章摘要（可选，≤512 字节）" />
            </Field>
            <Field label="封面图链接 picurl">
              <input className="input mono" value={a.picurl || ''} onChange={(e) => setArticle(idx, 'picurl', e.target.value)} placeholder="https://...（可选，JPG/PNG，大图建议 1068×455）" />
            </Field>
          </div>
        ))}
        {articles.length < 8 && (
          <button type="button" className="btn btn-ghost btn-dashed" onClick={() => patch({ articles: [...articles, { title: '', description: '', url: '', picurl: '' }] })}>
            + 添加一篇文章（{articles.length}/8）
          </button>
        )}
      </div>
    )
  }

  if (type === 'template_card') {
    return <TemplateCardEditor config={cfg} onChange={onChange} />
  }

  return <div className="form-error">不支持的消息类型：{type}</div>
}
