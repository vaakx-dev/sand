interface Waiter {
  grant(): void
  signal: AbortSignal
  onAbort(): void
}

interface ShellSlotsOptions {
  concurrent: number
  heavy: number
}

const defaultSlots = (cores: number): ShellSlotsOptions => ({
  concurrent: Math.max(3, cores),
  heavy: Math.max(1, Math.floor(cores / 2)),
})

const HEAVY_COMMAND =
  /\b(?:tsc|tsgo|tsrs|vrui-check|bun\s+(?:test|run\s+(?:build|check|test|typecheck))|(?:npm|pnpm|yarn)\s+(?:test|run\s+(?:build|check|test|typecheck))|vitest|jest|pytest|cargo\s+(?:build|test|check|clippy)|go\s+(?:build|test)|dotnet\s+(?:build|test)|gradle|gradlew|mvn|vite\s+build|webpack|turbo|nx\s+run|make|cmake|ninja|rustc|gcc|g\+\+|clang)\b/i

function heavyCommand(command: string) {
  return HEAVY_COMMAND.test(command)
}

function abortError(signal: AbortSignal) {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

function createSlots(limit: number) {
  let active = 0
  const queue: Waiter[] = []

  function release() {
    const next = queue.shift()
    if (next) {
      next.signal.removeEventListener('abort', next.onAbort)
      next.grant()
      return
    }
    active = Math.max(0, active - 1)
  }

  function lease() {
    let done = false
    return () => {
      if (done) return
      done = true
      release()
    }
  }

  function acquire(signal: AbortSignal, onWait?: (running: number) => void): Promise<() => void> {
    if (signal.aborted) return Promise.reject(abortError(signal))
    if (active < limit) {
      active++
      return Promise.resolve(lease())
    }
    onWait?.(active)
    return new Promise<() => void>((resolve, reject) => {
      const onAbort = () => {
        const index = queue.indexOf(waiter)
        if (index >= 0) queue.splice(index, 1)
        reject(abortError(signal))
      }
      const waiter: Waiter = {
        grant: () => resolve(lease()),
        signal,
        onAbort,
      }
      queue.push(waiter)
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  return { acquire }
}

function createShellSlots({ concurrent, heavy }: ShellSlotsOptions) {
  const general = createSlots(concurrent)
  const heavyGate = createSlots(Math.min(heavy, concurrent))

  function acquireHeavy(command: string, signal: AbortSignal, onWait?: (message: string) => void): Promise<() => void> {
    if (!heavyCommand(command)) return Promise.resolve(() => {})
    return heavyGate.acquire(signal, running => onWait?.(`Waiting for a heavy command slot (${running} running)…`))
  }

  async function acquire(command: string, signal: AbortSignal, onWait?: (message: string) => void) {
    if (!heavyCommand(command)) {
      return general.acquire(signal, running => onWait?.(`Waiting for a shell slot (${running} running)…`))
    }
    const releaseHeavy = await acquireHeavy(command, signal, onWait)
    try {
      const releaseGeneral = await general.acquire(signal, running => onWait?.(`Waiting for a shell slot (${running} running)…`))
      return () => {
        releaseGeneral()
        releaseHeavy()
      }
    } catch (error) {
      releaseHeavy()
      throw error
    }
  }

  return { acquire, acquireHeavy }
}

type ShellSlots = ReturnType<typeof createShellSlots>

export { createShellSlots, createSlots, defaultSlots, heavyCommand }
export type { ShellSlots }
