import type { AppAside, AppAsk, AppCall, AppOutput, AppSession, Effort, HandoffBlock } from '@sand/accounts/contract'
import type { ModelContent, StopReason, ToolResultBlock } from '@sand/chats/contract'

interface Wire {
  id?: string
  pid?: number
  prompt(content: ModelContent[], effort?: Effort): void
  steer?(content: ModelContent[]): void
  stop(): void
  close(): Promise<void>
  inject?(handoff: HandoffBlock): Promise<boolean>
  aside?(ask: AppAsk, signal?: AbortSignal): Promise<AppAside>
}

const BATCH_SETTLE_MS = 50
const STOPPED = 'sand stopped this turn'

class Turns {
  private readonly answers = new Map<string, PromiseWithResolvers<ToolResultBlock> | ToolResultBlock>()
  private running = false
  private stopped: PromiseWithResolvers<void> | undefined
  private batch: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly output: AppOutput) {}

  get stopping() {
    return !!this.stopped
  }

  result(id: string) {
    const answer = this.answers.get(id)
    if (answer && 'promise' in answer) return answer.promise
    if (answer) {
      this.answers.delete(id)
      return Promise.resolve(answer)
    }
    const waiting = Promise.withResolvers<ToolResultBlock>()
    this.answers.set(id, waiting)
    return waiting.promise
  }

  call(call: AppCall) {
    if (!this.running || this.stopped) return Promise.reject(new Error(STOPPED))
    this.output.call(call)
    this.pauseWhenSettled()
    return this.result(call.id)
  }

  finish(stopReason?: StopReason) {
    if (this.ended()) this.output.finish(stopReason)
  }

  fail(error: unknown) {
    if (this.ended()) this.output.fail(error)
  }

  session({ prompt, steer, stop, close, ...rest }: Wire): AppSession {
    return {
      ...rest,
      send: (content, effort) => {
        this.running = true
        prompt(content, effort)
      },
      ...(steer && { steer }),
      answer: (id, result) => {
        const waiting = this.answers.get(id)
        if (!waiting) this.answers.set(id, result)
        if (waiting && 'resolve' in waiting) {
          this.answers.delete(id)
          waiting.resolve(result)
        }
      },
      interrupt: () => this.interrupt(stop),
      close: () => {
        this.drop()
        return close()
      },
    }
  }

  private pauseWhenSettled() {
    clearTimeout(this.batch)
    this.batch = setTimeout(() => this.output.pause(), BATCH_SETTLE_MS)
  }

  private ended() {
    clearTimeout(this.batch)
    this.running = false
    const waiting = this.stopped
    this.stopped = undefined
    waiting?.resolve()
    return !waiting
  }

  private interrupt(stop: () => void) {
    this.drop()
    if (!this.running) return Promise.resolve()
    this.stopped ??= Promise.withResolvers<void>()
    stop()
    return this.stopped.promise
  }

  private drop() {
    clearTimeout(this.batch)
    this.answers.forEach(found => {
      if (!('promise' in found)) return
      found.promise.catch(() => {})
      found.reject(new Error(STOPPED))
    })
    this.answers.clear()
  }
}

export { Turns }
