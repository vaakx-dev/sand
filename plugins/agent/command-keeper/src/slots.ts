interface Capacity {
  concurrent: number
  heavy: number
}

interface Demand {
  heavy: boolean
  resource?: string
}

interface Claim extends Demand {
  foreground: boolean
}

interface Waiter {
  claim: Claim
  grant(release: () => void): void
}

const defaultSlots = (cores: number): Capacity => ({
  concurrent: Math.max(3, cores),
  heavy: Math.max(1, Math.floor(cores / 2)),
})

const HEAVY_COMMAND =
  /\b(?:tsc|tsgo|tsrs|bun\s+(?:test|run\s+(?:build|check|test|typecheck))|(?:npm|pnpm|yarn)\s+(?:test|run\s+(?:build|check|test|typecheck))|vitest|jest|pytest|cargo\s+(?:build|test|check|clippy)|go\s+(?:build|test)|dotnet\s+(?:build|test)|gradle|gradlew|mvn|vite\s+build|webpack|turbo|nx\s+run|make|cmake|ninja|rustc|gcc|g\+\+|clang)\b/i

function heavyCommand(command: string) {
  return HEAVY_COMMAND.test(command)
}

class Slots {
  #general = 0
  #heavy = 0
  #resources = new Set<string>()
  #queue = new Set<Waiter>()

  #capacity?: Capacity

  constructor(capacity?: Capacity) {
    this.#capacity = capacity
  }

  configure(capacity: Capacity) {
    this.#capacity = capacity
    this.#admit()
  }

  #admit() {
    for (const waiter of this.#queue) {
      if (this.#blocked(waiter.claim)) continue
      this.#queue.delete(waiter)
      waiter.grant(this.#hold(waiter.claim))
    }
  }

  #blocked({ heavy, foreground, resource }: Claim) {
    const capacity = this.#capacity
    if (!capacity) return 'Waiting for shell capacity settings…'
    if (resource && this.#resources.has(resource)) return `Waiting for exclusive use of ${resource}…`
    if (heavy && this.#heavy >= Math.min(capacity.heavy, capacity.concurrent)) return `Waiting for a heavy command slot (${this.#heavy} running)…`
    if (foreground && this.#general >= capacity.concurrent) return `Waiting for a shell slot (${this.#general} running)…`
    return undefined
  }

  adopt(heavy: boolean) {
    return this.#hold({ heavy, foreground: false })
  }

  #hold({ heavy, foreground, resource }: Claim) {
    if (heavy) this.#heavy++
    if (foreground) this.#general++
    if (resource) this.#resources.add(resource)
    let released = false
    return () => {
      if (released) return
      released = true
      if (heavy) this.#heavy--
      if (foreground) this.#general--
      if (resource) this.#resources.delete(resource)
      this.#admit()
    }
  }

  async acquire(claim: Claim, signal: AbortSignal, onWait?: (message: string) => void) {
    signal.throwIfAborted()
    const reason = this.#blocked(claim)
    if (!reason) return this.#hold(claim)
    const pending = Promise.withResolvers<() => void>()
    const waiter = { claim, grant: pending.resolve }
    this.#queue.add(waiter)
    const cancel = () => {
      if (this.#queue.delete(waiter)) pending.reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      onWait?.(reason)
      return await pending.promise
    } finally {
      this.#queue.delete(waiter)
      signal.removeEventListener('abort', cancel)
    }
  }
}

export { Slots, defaultSlots, heavyCommand }
export type { Capacity, Demand }
