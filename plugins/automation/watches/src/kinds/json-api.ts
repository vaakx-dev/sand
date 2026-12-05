import { clip, isRecord, oneLine, plural } from '@sand/util'
import { z } from 'zod'
import type { Kind, KindContext } from '../contract'
import { fetchText, poll } from './poll'

type Step = string | number | '*'

const stepPattern = /\.?([A-Za-z_$][\w$-]*)|\[(\d+|\*)\]|\["([^"]*)"\]/y
const missing = '(missing)'
const valueMost = 300
const detailMost = 4_000

const parsePath = (path: string): Step[] | undefined => {
  const body = path.trim().replace(/^\$\.?/, '')
  const steps: Step[] = []
  stepPattern.lastIndex = 0
  while (stepPattern.lastIndex < body.length) {
    const at = stepPattern.lastIndex
    const match = stepPattern.exec(body)
    if (!match || match.index !== at) return
    const [text, name, index, quoted] = match
    if (name && at > 0 && !text.startsWith('.')) return
    steps.push(name ?? quoted ?? (index === '*' ? '*' : Number(index)))
  }
  return steps
}

const pick = (value: unknown, steps: Step[]): unknown[] => {
  const [step, ...rest] = steps
  if (step === undefined) return [value]
  if (step === '*') return Array.isArray(value) ? value.flatMap(item => pick(item, rest)) : isRecord(value) ? Object.values(value).flatMap(item => pick(item, rest)) : []
  if (typeof step === 'number') return Array.isArray(value) && step < value.length ? pick(value[step], rest) : []
  return isRecord(value) && step in value ? pick(value[step], rest) : []
}

const isList = (path: string) => parsePath(path)?.includes('*') ?? false

const extract = (value: unknown, path: string) => {
  const found = pick(value, parsePath(path) ?? [])
  if (isList(path)) return JSON.stringify(found)
  return found.length ? JSON.stringify(found[0]) : missing
}

const input = z.object({
  url: z.url().describe('The JSON endpoint to poll'),
  paths: z
    .array(z.string().trim().min(1).refine(path => parsePath(path) !== undefined, 'use a path like data.status, items[0].name or items[*].id'))
    .min(1)
    .describe('Values to follow, like data.status, items[0].name or items[*].id'),
  headers: z.record(z.string(), z.string()).optional().describe('Request headers, like an API key'),
  every_minutes: z.number().int().min(1).default(15).describe('How often to poll, in minutes'),
})

const seen = z.record(z.string(), z.string())

const shown = (json: string) => oneLine(json, valueMost)

const listDiff = (before: string, after: string) => {
  const items = (json: string) => (json === missing ? [] : (JSON.parse(json) as unknown[]).map(item => JSON.stringify(item)))
  const old = new Set(items(before))
  const now = new Set(items(after))
  return [...[...now].filter(item => !old.has(item)).map(item => `+ ${shown(item)}`), ...[...old].filter(item => !now.has(item)).map(item => `- ${shown(item)}`)]
}

const pathLine = (path: string, before: string, after: string) => {
  if (!isList(path)) return `${path}: ${shown(before)} → ${shown(after)}`
  const lines = listDiff(before, after)
  return [`${path}:`, ...(lines.length ? lines : ['  order changed'])].join('\n')
}

const check = async (url: string, paths: string[], headers: Record<string, string> | undefined, context: KindContext) => {
  const text = await fetchText(url, context.signal, { accept: 'application/json', ...headers })
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`${url} didn't answer with JSON`)
  }
  const now = Object.fromEntries(paths.map(path => [path, extract(value, path)]))
  const saved = seen.safeParse(context.state)
  context.save(now)
  if (!saved.success) return
  const changed = paths.filter(path => saved.data[path] !== undefined && saved.data[path] !== now[path])
  if (!changed.length) return
  const single = changed.length === 1 && !isList(changed[0]!) ? changed[0] : undefined
  const summary = single ? `${single} changed to ${shown(now[single]!)}` : `${plural(changed.length, 'value')} changed at ${new URL(url).host}`
  const detail = clip(changed.map(path => pathLine(path, saved.data[path]!, now[path]!)).join('\n'), detailMost)
  context.emit({ at: Date.now(), from: url, summary: oneLine(summary, 200), detail })
}

export const jsonApi: Kind<typeof input> = {
  name: 'json-api',
  label: 'JSON API',
  description: 'Polls a JSON URL and reports when the values at the given paths change',
  input,
  describe: ({ url, paths }) => `${paths.join(', ')} at ${url}`,
  start({ url, paths, headers, every_minutes }, context) {
    poll(every_minutes, context, () => check(url, paths, headers, context))
  },
}
