import { start } from '@sand/process-tree'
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
    stop() {
      clearTimeout(timer)
      timer = undefined
      buffered = ''
    },
  }
}

interface KeeperHooks {
  started(command: KeptCommand): void
  output(id: string, text: string): void
  exit(last: KeptCommand, code: number): void
}

interface Held {
  spec: CommandSpec
  pid: number
  started: number
  output: OutputTail
  stopBatch(): void
  kill(): Promise<void>
}

const keptOf = ({ spec, pid, started, output }: Held): KeptCommand => ({ ...spec, pid, started, output: output.snapshot() })

export class Keeper {
  readonly #held = new Map<string, Held>()
  readonly #hooks: KeeperHooks

  constructor(hooks: KeeperHooks) {
    this.#hooks = hooks
  }

  start({ argv, verbatim, ...spec }: Launch) {
    const output = outputTail()
    const batcher = createOutputBatcher(text => this.#hooks.output(spec.id, text))
    const running = start(
      argv,
      text => {
        output.write(text)
        batcher.push(text)
      },
      { cwd: spec.cwd, verbatim, env: AGENT_ENV, priority: 'below-normal' },
    )
    const held: Held = { spec, pid: running.pid, started: Date.now(), output, stopBatch: batcher.stop, kill: running.kill }
    this.#held.set(spec.id, held)
    void running.exited.then(code => {
      batcher.flush()
      this.#held.delete(spec.id)
      this.#hooks.exit(keptOf(held), code)
    })
    this.#hooks.started(keptOf(held))
    return running.pid
  }

  kept() {
    return [...this.#held.values()].map(keptOf)
  }

  holds() {
    return this.#held.size > 0
  }

  async stop(id: string) {
    const held = this.#held.get(id)
    held?.stopBatch()
    await held?.kill()
  }

  async close() {
    await Promise.all(
      [...this.#held.values()].map(held => {
        held.stopBatch()
        return held.kill()
      }),
    )
  }
}
