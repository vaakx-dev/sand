const SLOW_MS = 200

export function phase(name: string) {
  const start = performance.now()
  return (count?: number) => {
    const elapsed = performance.now() - start
    if (elapsed >= SLOW_MS) console.warn(JSON.stringify({ event: 'runtime.slow', phase: name, durationMs: Math.round(elapsed), count }))
  }
}
