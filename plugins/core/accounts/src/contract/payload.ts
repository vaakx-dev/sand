import { isRecord } from '@sand/util'

const TEXT_BYTES = 512 * 1024
const ARGUMENT_BYTES = 256 * 1024
const FIELD_BYTES = 4096
const MAX_NESTING = 512

function clip(text: string, limit: number): string {
  if (text.length * 3 <= limit || Buffer.byteLength(text) <= limit) return text
  const bytes = Buffer.from(text)
  const note = (omitted: number) => `\n[… ${omitted} bytes omitted; use history_read for the full item …]\n`
  const side = Math.floor((limit - Buffer.byteLength(note(bytes.length))) / 2)
  let head = side
  let tail = bytes.length - side
  while ((bytes[head]! & 0xc0) === 0x80) head--
  while ((bytes[tail]! & 0xc0) === 0x80) tail++
  return bytes.toString('utf8', 0, head) + note(tail - head) + bytes.toString('utf8', tail)
}

function wireText(text: string, prefix = ''): string {
  if (!prefix) return clip(text, TEXT_BYTES)
  const remaining = TEXT_BYTES - Buffer.byteLength(prefix)
  if (remaining < FIELD_BYTES) return clip(prefix + text, TEXT_BYTES)
  return prefix + clip(text, remaining)
}

function tooDeep(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object') return false
  if (depth >= MAX_NESTING) return true
  if (Array.isArray(value)) return value.some(item => tooDeep(item, depth + 1))
  if (!isRecord(value)) return false
  for (const key in value) {
    if (Object.hasOwn(value, key) && tooDeep(value[key], depth + 1)) return true
  }
  return false
}

function wireArguments(input: unknown) {
  if (tooDeep(input)) {
    const summary = { _truncated: true }
    return { json: JSON.stringify(summary), input: summary }
  }
  const json = JSON.stringify(input ?? {})
  const bytes = Buffer.byteLength(json)
  if (bytes <= ARGUMENT_BYTES) return { json, input }
  const summary = { _truncated: true, _bytes: bytes }
  if (isRecord(input)) {
    const value = { ...input, ...summary }
    const compact = JSON.stringify(value, (_, field: unknown) => typeof field === 'string' ? clip(field, FIELD_BYTES) : field)
    if (Buffer.byteLength(compact) <= ARGUMENT_BYTES) return { json: compact, input: JSON.parse(compact) as unknown }
  }
  return { json: JSON.stringify(summary), input: summary }
}

export { wireArguments, wireText }
