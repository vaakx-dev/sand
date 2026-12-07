interface BackoffOptions {
  baseMs: number
  maxMs: number
  jitter?: readonly [min: number, max: number]
  random?: () => number
}

function backoffDelay(failures: number, { baseMs, maxMs, jitter, random = Math.random }: BackoffOptions): number {
  const capped = Math.min(maxMs, baseMs * 2 ** failures)
  if (!jitter) return capped
  const [min, max] = jitter
  return capped * (min + random() * (max - min))
}

export { type BackoffOptions, backoffDelay }
