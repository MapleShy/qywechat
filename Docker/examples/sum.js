#!/usr/bin/env node
/** 求和脚本（Node.js）：stdin 读 {"a": 数字, "b": 数字}，stdout 输出 {"sum": 和}。 */
const fs = require('fs')

function toNumber(value, name) {
  const text = value === null || value === undefined ? '' : String(value).trim()
  const num = text === '' ? NaN : Number(text)
  if (!Number.isFinite(num)) throw new Error(`参数 ${name} 必须是数字，收到：${JSON.stringify(value)}`)
  return num
}

try {
  const data = JSON.parse(fs.readFileSync(0, 'utf8').trim() || '{}')
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('stdin 必须是 JSON 对象，例如 {"a": 5, "b": 3}')
  }
  const sum = toNumber(data.a, 'a') + toNumber(data.b, 'b')
  // toPrecision(15) 去掉 0.1 + 0.2 = 0.30000000000000004 这类浮点尾巴
  console.log(JSON.stringify({ sum: Number(sum.toPrecision(15)) }))
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
