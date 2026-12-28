import { errorMessage } from '@sand/util'
import { event, service, type Dispose } from 'drydock'
import type { output, z, ZodObject } from 'zod'

export interface Change {
  at: number
  from: string
  summary: string
  detail?: string
  key?: string
}

export interface KindContext {
  id: string
  subject: string
  state: unknown
  save(state: unknown): void
  emit(change: Change): void
  fail(error: unknown): void
  finish(): void
  signal: AbortSignal
}

export interface Started {
  stop?: Dispose
  info?: Record<string, string>
}

export interface Kind<S extends ZodObject = ZodObject> {
  name: string
  label: string
  description: string
  input: S
  describe(input: output<S>): string
  start(input: output<S>, context: KindContext): Started | void | Promise<Started | void>
}

export interface Filter {
  include?: string
  exclude?: string
}

export interface Pace {
  cooldownMinutes?: number
  wakesPerHour?: number
}

export interface Watch {
  id: string
  owner: string
  subject: string
  kind: string
  input: Record<string, unknown>
  label: string
  data: unknown
  filter?: Filter
  pace?: Pace
  target: string
  paused?: boolean
  info?: Record<string, string>
  created: number
  changed?: number
  error?: string
}

export interface NewWatch {
  owner: string
  subject: string
  kind: string
  input: Record<string, unknown>
  label: string
  data?: unknown
  filter?: Filter
  pace?: Pace
}

export type Handled = 'done' | 'kept'

export type Handler = (watch: Watch, changes: Change[], signal: AbortSignal) => Promise<Handled>

export interface Watches {
  kind<S extends ZodObject>(kind: Kind<S>): Dispose
  kinds(): Kind[]
  handle(owner: string, handler: Handler): Dispose
  create(spec: NewWatch): Promise<Watch>
  update(id: string, label: string, data: unknown): Watch
  pause(id: string, paused: boolean): Watch
  remove(id: string): boolean
  get(id: string): Watch | undefined
  list(owner: string, subject?: string): Watch[]
}

const PATTERN_MOST = 200

const TOKEN = /\\.|\[(?:\\.|[^\]\\])*\]|\{\d+(?:,\d*)?\}|[^\\[{()*+]+|./gs

const REPEAT = /^(?:[*+]|\{\d)/

const repeats = (token: string | undefined) => token !== undefined && REPEAT.test(token)

const nestedRepeat = (source: string) => {
  const tokens = source.match(TOKEN) ?? []
  const groups = [false]
  for (const [index, token] of tokens.entries()) {
    switch (token) {
      case '(':
        groups.push(false)
        break
      case ')': {
        const inner = groups.pop() ?? false
        if (inner && repeats(tokens[index + 1])) return true
        groups[groups.length - 1] ||= inner
        break
      }
      default:
        if (repeats(token)) groups[groups.length - 1] = true
    }
  }
  return false
}

const compileProblem = (source: string) => {
  try {
    new RegExp(source)
    return undefined
  } catch (error) {
    return `Not a valid regex: ${errorMessage(error)}`
  }
}

export const patternProblem = (source: string) => {
  if (source.length > PATTERN_MOST) return `Keep a regex under ${PATTERN_MOST} characters`
  const broken = compileProblem(source)
  if (broken) return broken
  if (nestedRepeat(source)) return 'Nested repeats like (a+)+ can hang the watcher; use a simpler regex'
  return undefined
}

export const checkPattern = (source: string, context: z.core.$RefinementCtx<string>) => {
  const problem = patternProblem(source)
  if (problem) context.addIssue({ code: 'custom', message: problem })
}

export const watches = service<Watches>('watches')

export const watchChange = event<(watch: Watch) => void>('watch.change')
export const watchRemove = event<(watch: Watch) => void>('watch.remove')
export const kindsChange = event<() => void>('watch.kinds')
