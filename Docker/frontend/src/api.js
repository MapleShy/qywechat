export class ApiError extends Error {
  constructor(message, status, data) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

function formatDetail(detail, fallback) {
  if (!detail) return fallback
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === 'string') return item
        const loc = Array.isArray(item?.loc) ? item.loc.filter((x) => x !== 'body').join('.') : ''
        return `${loc ? loc + '：' : ''}${item?.msg || JSON.stringify(item)}`
      })
      .join('；')
  }
  if (typeof detail === 'object') {
    const base = detail.message || fallback
    if (Array.isArray(detail.errors) && detail.errors.length) return `${base}：${detail.errors.join('；')}`
    return base
  }
  return fallback
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} }
  if (form) {
    opts.body = form
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json'
    opts.body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(`/api${path}`, opts)
  } catch (e) {
    throw new ApiError('无法连接到服务，请确认服务已启动', 0)
  }
  let data = null
  const text = await res.text()
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { detail: text }
    }
  }
  if (!res.ok) {
    const msg = formatDetail(data?.detail ?? data?.message, `请求失败（HTTP ${res.status}）`)
    if (res.status === 401 && !path.startsWith('/auth')) {
      window.dispatchEvent(new CustomEvent('rb-auth-expired'))
    }
    throw new ApiError(msg, res.status, data)
  }
  return data
}

export function apiUrl(path) {
  return `/api${path}`
}

export function errText(e) {
  return e?.message || '操作失败'
}
