import { clip } from '@sand/util'
import { z } from 'zod'
import type { Tool } from './contract'
import { spec } from './catalog/spec'

const MAX_ERRORS = 6
const MAX_LINE = 220

interface Range {
  path: string
  message: string
  first: number
  last: number
}

function grouped(issues: z.ZodError['issues']) {
  const ranges = new Map<string, Range>()
  const errors: Range[] = []
  for (const { path, message } of issues) {
    const position = path.findLastIndex(part => typeof part === 'number')
    const index = Number(path[position] ?? -1)
    const field = z.core.toDotPath(path)
    const key = JSON.stringify([path.slice(0, position), path.slice(position + 1), message])
    const previous = ranges.get(key)
    if (previous && index === previous.last + 1) {
      previous.last = index
      continue
    }
    const range = { path: field, message, first: index, last: index }
    errors.push(range)
    ranges.set(key, range)
  }
  return errors
}

function describe({ path, message, first, last }: Range) {
  const field = first === last ? path : path.replace(/\[\d+\](?!.*\[\d+\])/, `[${first}..${last}]`)
  return clip(field ? `${field}: ${message}` : message, MAX_LINE)
}

export function invalidInputText(tool: Tool, error: z.ZodError) {
  const errors = grouped(error.issues)
  const lines = errors.slice(0, MAX_ERRORS).map(describe)
  if (errors.length > MAX_ERRORS) lines.push(`… ${errors.length - MAX_ERRORS} more errors`)
  const { required } = spec(tool).inputSchema
  if (Array.isArray(required) && required.length) lines.push(clip(`Required: { ${required.join(', ')} }`, MAX_LINE))
  return `Invalid input:\n${lines.join('\n')}`
}
