import type { AttemptResult, ConnectionStatus, Route } from '@sand/devices-contract'

const triggers = ['visible', 'online', 'offline', 'focus', 'pageshow', 'network']
export const wakeTrigger = (cause?: string) => cause && triggers.includes(cause) ? cause : 'retry'

type Detail =
  | { event: 'wake'; trigger: string }
  | { event: 'state'; phase: ConnectionStatus['phase'] }
  | { event: 'dial'; routes: number }
  | { event: 'route'; route: Route['kind']; result: AttemptResult; ms?: number }
  | { event: 'auth' | 'connected' | 'ping'; route: Route['kind']; ms: number }
  | { event: 'close'; code: number }
  | { event: 'zombie-closed'; route: Route['kind'] }
  | { event: 'timeout' | 'dial-error' | 'silent' | 'ping-failed'; ms: number }

const events: (Detail & { at: number })[] = []
export const connectionEvents = () => events.slice()

if (typeof window !== 'undefined') Object.assign(window, { sandConnectionEvents: connectionEvents })

export const trace = (detail: Detail) => {
  const entry = { ...detail, at: Date.now() }
  events.push(entry)
  if (events.length > 128) events.shift()
  if (typeof window === 'undefined') return
  if (['timeout', 'dial-error', 'ping-failed', 'silent', 'zombie-closed'].includes(detail.event)) console.warn('[connect]', entry)
  else console.info('[connect]', entry)
}
