import { start } from '@sand/process-tree'
import { duration, errorMessage } from '@sand/util'
import type { RunForeground } from './foreground'
import type { CommandSpec, KeptCommand, Launch } from './contract'
import { outputTail, type OutputTail } from './output'

const OUTPUT_FLUSH_MS = 100
const OUTPUT_BATCH_CHARS = 16_384
const OUTPUT_MAX_CHARS = 30_000
const AGENT_ENV = { SAND_AGENT: '1' }

const createOutputBatcher = (emit: (text: string) => void) => {
  let buffered = ''
  let timer: Timer | undefined

  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (!buffered) return
    const text = buffered
    buffered = ''
    emit(text)
  }

  return {
    push(text: string) {
      buffered += text
      if (buffered.length > OUTPUT_MAX_CHARS) buffered = buffered.slice(-OUTPUT_MAX_CHARS)
      if (buffered.length >= OUTPUT_BATCH_CHARS) return flush()
      timer ??= setTimeout(flush, OUTPUT_FLUSH_MS)
    },
    flush,
  }
}

interface KeeperHooks {
  started(command: KeptCommand): void
  output(id: string, text: string): void
  exit(last: KeptCommand, code: number): void
}

interface Held {
  spec: CommandSpec
  started: number
  output: OutputTail
  process: Pick<ReturnType<typeof start>, 'pid' | 'kill'>
}

function keptOf({ spec, process, started, output }: Held): KeptCommand {
  return { ...spec, pid: process.pid, started, output: output.snapshot() }
}

export class Keeper {
  readonly #held = new Map<string, Held>()
  readonly #resources = new Map<string, { owner: string; started: number }>()
  readonly #hooks: KeeperHooks

  constructor(hooks: KeeperHooks) {
    this.#hooks = hooks
  }

  #acquire(resource: string | undefined, owner: string, started: number) {
    if (!resource) return
    const holder = this.#resources.get(resource)
    if (holder) {
      const elapsed = duration(Math.max(0, Date.now() - holder.started))
      throw new Error(`Resource "${resource}" is busy: held by ${holder.owner} for ${elapsed}. Retry after it finishes.`)
    }
    this.#resources.set(resource, { owner, started })
    return () => this.#resources.delete(resource)
  }

  foreground: RunForeground = async ({ signal, resource, owner }, run) => {
    signal.throwIfAborted()
    const release = this.#acquire(resource, owner, Date.now())
    try {
      return await run(signal)
    } finally {
      release?.()
    }
  }

  #claim(spec: CommandSpec, started: number) {
    if (this.#held.has(spec.id)) throw new Error(`Command ${spec.id} is already running`)
    const release = this.#acquire(spec.resource, `${spec.id} (${spec.label}) in ${spec.conversation}`, started)
    return () => {
      this.#held.delete(spec.id)
      release?.()
    }
  }

  adopt({ started, pid, output: snapshot, ...spec }: KeptCommand, kill: () => Promise<void>) {
    if (!pid) throw new Error('Cannot adopt a command without a process')
    const output = outputTail(snapshot)
    const held = { spec, started, output, process: { pid, kill } }
    const release = this.#claim(spec, started)
    this.#held.set(spec.id, held)
    return {
      write: (text: string) => {
        output.write(text)
        this.#hooks.output(spec.id, text)
      },
      exit: (code: number) => {
        release()
        this.#hooks.exit(keptOf(held), code)
      },
    }
  }

  start({ argv, verbatim, ...spec }: Launch) {
    const output = outputTail()
    const batcher = createOutputBatcher(text => this.#hooks.output(spec.id, text))
    const started = Date.now()
    const release = this.#claim(spec, started)
    let running: ReturnType<typeof start>
    try {
      running = start(argv, text => {
        output.write(text)
        batcher.push(text)
      }, { cwd: spec.cwd, verbatim, env: AGENT_ENV, priority: 'below-normal' })
    } catch (error) {
      release()
      throw error
    }
    const held = { spec, started, output, process: running }
    this.#held.set(spec.id, held)
    void running.exited.catch(error => {
      const message = errorMessage(error)
      output.write(message)
      batcher.push(message)
      return -1
    }).then(code => {
      release()
      batcher.flush()
      this.#hooks.exit(keptOf(held), code)
    })
    this.#hooks.started(keptOf(held))
  }

  kept() {
    return [...this.#held.values()].map(keptOf)
  }

  active() {
    return [...this.#held.keys()]
  }

  async stop(id: string) {
    await this.#held.get(id)?.process.kill()
  }

  async close() {
    await Promise.all([...this.#held.keys()].map(id => this.stop(id)))
  }
}
