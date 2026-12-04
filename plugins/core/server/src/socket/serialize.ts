import type { Session, SessionInfo } from '@sand/chats/contract'

const isPlain = (value: object): value is Record<string, unknown> => {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export const isSession = (value: object): value is Session => 'owner' in value && 'path' in value && typeof value.path === 'function'

export const info = (session: Session): SessionInfo => ({
  id: session.id,
  created: session.created,
  cwd: session.cwd,
  project: session.project,
  head: session.head,
  kind: session.kind,
  parent: session.parent,
  origin: session.origin,
  title: session.title,
  talked: session.talked,
  seen: session.seen,
  pinned: session.pinned,
  archived: session.archived,
  snoozed: session.snoozed,
  position: session.position,
})

const trimBlock = (value: Record<string, unknown>): Record<string, unknown> | undefined => {
  const kind = value.type
  if (kind === 'thinking' && typeof value.signature === 'string') {
    const { signature: _, ...rest } = value
    return rest
  }
  if (kind === 'redacted_thinking' && typeof value.data === 'string' && value.data) return { ...value, data: '' }
  if ((kind === 'image' || kind === 'document') && typeof value.data === 'string') {
    const { data: _, ...rest } = value
    return rest
  }
  return undefined
}

const prepareArray = (value: unknown[]): unknown[] => {
  let copy: unknown[] | undefined
  for (let index = 0; index < value.length; index++) {
    const item = value[index]
    if (!item || typeof item !== 'object') continue
    const next = prepareWire(item)
    if (next === item) continue
    copy ??= value.slice()
    copy[index] = next
  }
  return copy ?? value
}

const prepareObject = (value: Record<string, unknown>): Record<string, unknown> => {
  const trimmed = trimBlock(value)
  if (trimmed) return trimmed
  let copy: Record<string, unknown> | undefined
  for (const key in value) {
    const item = value[key]
    if (!item || typeof item !== 'object') continue
    const next = prepareWire(item)
    if (next === item) continue
    copy ??= { ...value }
    copy[key] = next
  }
  return copy ?? value
}

const prepareWire = (value: unknown): unknown => {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return prepareArray(value)
  if (value instanceof AbortSignal) return undefined
  if (isSession(value)) return { $session: info(value) }
  return isPlain(value) ? prepareObject(value) : value
}

export const stringifyWire = (value: unknown): string => JSON.stringify(prepareWire(value))
