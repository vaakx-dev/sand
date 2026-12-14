import type { Caller } from '.'

const closeReasons = new Set(['normal', 'going away', 'idle timeout', 'removed', 'unknown', 'nonce', 'restart', 'shutdown'])

export function connectionLog(event: string, fields: Record<string, string | number | undefined | null> = {}) {
  console.error(JSON.stringify({ time: new Date().toISOString(), event, ...fields }))
}

export function deviceHint(device: string) {
  return new Bun.CryptoHasher('sha256').update(device).digest('hex').slice(0, 12)
}

export function socketDiagnostics(caller?: Caller) {
  const start = performance.now()
  let last = start
  return {
    activity() {
      last = performance.now()
    },
    snapshot(code?: number, reason?: string) {
      const now = performance.now()
      return {
        device: caller && deviceHint(caller.device),
        kind: caller?.kind,
        ageMs: Math.round(now - start),
        idleMs: Math.round(now - last),
        code,
        reason: reason && !closeReasons.has(reason) ? 'redacted' : reason,
      }
    },
  }
}
