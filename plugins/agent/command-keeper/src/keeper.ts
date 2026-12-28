import { start } from '@sand/process-tree'
import { errorMessage } from '@sand/util'
import type { RunForeground } from './foreground'
import { type Capacity, heavyCommand, Slots } from './slots'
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
  controller: AbortController
  waiting?: string
  process?: Pick<ReturnType<typeof start>, 'pid' | 'kill'>
}

function keptOf({ spec, process, started, output, waiting }: Held): KeptCommand {
  return { ...spec, pid: process?.pid, started, output: output.snapshot(), waiting }
}

export class Keeper {
  readonly #held = new Map<string, Held>()
  readonly #hooks: KeeperHooks
  readonly #slots: Slots

  constructor(hooks: KeeperHooks, capacity?: Capacity) {
    this.#hooks = hooks
    this.#slots = new Slots(capacity)
  }

  configure(capacity: Capacity) {
    this.#slots.configure(capacity)
  }

  foreground: RunForeground = async ({ signal, onWait, ...demand }, run) => {
    const release = await this.#slots.acquire({ ...demand, foreground: true }, signal, onWait)
    try {
      signal.throwIfAborted()
      return await run(signal)
    } finally {
      release()
    }
  }

  adopt({ started, pid, output: snapshot, ...spec }: KeptCommand, kill: () => Promise<void>) {
    if (!pid) throw new Error('Cannot adopt a command without a process')
    const output = outputTail(snapshot)
    const held = { spec, started, output, controller: new AbortController(), process: { pid, kill } }
    const release = this.#slots.adopt(heavyCommand(spec.command))
    this.#held.set(spec.id, held)
    return {
      write: (text: string) => {
        output.write(text)
        this.#hooks.output(spec.id, text)
      },
      exit: (code: number) => {
        this.#held.delete(spec.id)
        release()
        this.#hooks.exit(keptOf(held), code)
      },
    }
  }

  start({ argv, verbatim, ...spec }: Launch) {
    if (this.#held.has(spec.id)) throw new Error(`Command ${spec.id} is already running`)
    const held: Held = { spec, started: Date.now(), output: outputTail(), controller: new AbortController() }
    this.#held.set(spec.id, held)
    const demand = { heavy: heavyCommand(spec.command), resource: spec.resource, foreground: false }
    const { signal } = held.controller
    const admission = this.#slots.acquire(demand, signal, message => {
      held.waiting = message
      this.#hooks.started(keptOf(held))
    })
    void this.#run(held, admission, argv, verbatim)
  }

  async #run(held: Held, admission: Promise<() => void>, argv: string[], verbatim: boolean) {
    const { spec, output, controller } = held
    const batcher = createOutputBatcher(text => this.#hooks.output(spec.id, text))
    let release: (() => void) | undefined
    let code = -1
    try {
      release = await admission
      controller.signal.throwIfAborted()
      delete held.waiting
      const running = start(argv, text => {
        output.write(text)
        batcher.push(text)
      }, { cwd: spec.cwd, verbatim, env: AGENT_ENV, priority: 'below-normal' })
      held.process = running
      this.#hooks.started(keptOf(held))
      code = await running.exited
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = errorMessage(error)
        output.write(message)
        batcher.push(message)
      }
    } finally {
      this.#held.delete(spec.id)
      release?.()
      batcher.flush()
      this.#hooks.exit(keptOf(held), code)
    }
  }

  kept() {
    return [...this.#held.values()].map(keptOf)
  }

  active() {
    return [...this.#held.keys()]
  }

  async stop(id: string) {
    const held = this.#held.get(id)
    if (!held) return
    held.controller.abort()
    await held.process?.kill()
  }

  async close() {
    await Promise.all([...this.#held.keys()].map(id => this.stop(id)))
  }
}
