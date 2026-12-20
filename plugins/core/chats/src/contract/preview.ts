import { isRecord } from '@sand/util'

export function jsonPreview(value: unknown, limit: number) {
  let text = ''
  let truncated = false

  function add(token: string) {
    const remaining = limit - text.length
    if (token.length > remaining) truncated = true
    text += token.slice(0, remaining)
  }

  function quoted(raw: string) {
    add(JSON.stringify(raw.slice(0, limit - text.length)))
  }

  function visit(item: unknown, depth: number) {
    if (depth > 64) {
      truncated = true
      return
    }
    if (typeof item === 'string') return quoted(item)
    if (Array.isArray(item)) {
      add('[')
      for (let i = 0; !truncated && i < item.length; i++) {
        if (i) add(',')
        visit(item[i], depth + 1)
      }
      add(']')
      return
    }
    if (!isRecord(item)) return add(JSON.stringify(item) ?? 'null')
    add('{')
    let first = true
    for (const key in item) {
      if (truncated) break
      if (!Object.hasOwn(item, key) || item[key] === undefined) continue
      if (!first) add(',')
      first = false
      quoted(key)
      add(':')
      if (!truncated) visit(item[key], depth + 1)
    }
    add('}')
  }

  visit(value, 0)
  return { text, truncated }
}
