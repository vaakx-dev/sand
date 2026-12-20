import { errorMessage } from '@sand/util'
import { sampleRate } from '../audio'
import type { PartialText } from '../contract'
import { log } from './log'
import { Segments } from './segments'

interface Recognition {
  id: string
  model: string
  replay?: boolean
  partial(result: PartialText): void
  recognize(pcm: Float32Array, signal: AbortSignal, prompt: string): Promise<string>
  finalize?(text: string, signal: AbortSignal): Promise<string>
  preview?(pcm: Float32Array, signal: AbortSignal): Promise<string>
}

class Stream {
  readonly #input: Recognition
  readonly #segments = new Segments()
  readonly #controller = new AbortController()
  readonly #started = performance.now()
  readonly #pending: Float32Array[] = []
  readonly #committed: string[] = []
  #chunks = 0
  #samples = 0
  #inferenceMs = 0
  #passes = 0
  #firstPartialMs: number | undefined
  #processing: Promise<void> | undefined
  #failure: Error | undefined
  #previewing = false
  #stopped = false
  #finishing: Promise<string[]> | undefined

  constructor(input: Recognition) {
    this.#input = input
    log('start', { id: input.id, model: input.model })
  }

  get id() {
    return this.#input.id
  }

  chunk(index: number, pcm: string) {
    if (this.#stopped || index !== this.#chunks) throw new Error('Voice audio arrived out of order.')
    const bytes = Buffer.from(pcm, 'base64')
    if (!bytes.length || bytes.length % 2) throw new Error('Invalid voice audio.')
    if (this.#pending.length >= 5) throw new Error('Transcription fell behind. Stop and retry.')
    this.#chunks++
    this.#samples += bytes.length / 2
    this.#segments.append(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2), clip => this.#pending.push(clip))
    if (this.#pending.length) {
      this.#start()
      if (this.#input.replay) return this.#processing?.then(() => {
        if (this.#failure) throw this.#failure
        return undefined
      })
      if (this.#failure || this.#pending.length >= 4) return 'Dictation paused because transcription fell behind.'
      return
    }
    if (this.#input.replay || !this.#input.preview || this.#previewing) return
    const clip = this.#segments.preview()
    if (clip) void this.#preview(clip, this.#input.preview)
  }

  finish(chunks: number) {
    if (chunks !== this.#chunks) throw new Error('The recording is missing audio.')
    this.#finishing ??= this.#finish().finally(() => { this.#finishing = undefined })
    return this.#finishing
  }

  cancel(reason: string) {
    this.#controller.abort()
    this.#pending.length = 0
    log('abort', { id: this.id, reason, chunks: this.#chunks })
  }

  #publish(text: string, committed: boolean) {
    if (text) this.#firstPartialMs ??= Math.round(performance.now() - this.#started)
    this.#input.partial({ id: this.id, index: this.#committed.length, text, committed })
  }

  async #preview(clip: Float32Array, preview: NonNullable<Recognition['preview']>) {
    const index = this.#committed.length
    this.#previewing = true
    const start = performance.now()
    try {
      this.#passes++
      const text = await preview(clip, this.#controller.signal)
      if (this.#stopped || this.#controller.signal.aborted || this.#pending.length || index !== this.#committed.length) return
      if (text) this.#publish(text, false)
    } catch (error) {
      if (!this.#controller.signal.aborted && !this.#pending.length && !this.#stopped) log('preview_error', { id: this.id, error: errorMessage(error) })
    } finally {
      this.#inferenceMs += performance.now() - start
      this.#previewing = false
    }
  }

  #start() {
    if (this.#failure || this.#processing) return
    this.#processing = this.#drain().catch(error => {
      this.#failure = new Error(errorMessage(error))
      if (!this.#controller.signal.aborted) log('error', { id: this.id, error: this.#failure.message })
    }).finally(() => {
      this.#processing = undefined
      if (this.#pending.length) this.#start()
    })
  }

  async #drain() {
    const { signal } = this.#controller
    while (this.#pending.length) {
      const start = performance.now()
      this.#passes++
      const text = await this.#input.recognize(this.#pending[0]!, signal, this.#committed.at(-1)?.slice(-512) ?? '')
      this.#inferenceMs += performance.now() - start
      signal.throwIfAborted()
      this.#publish(text, true)
      this.#committed.push(text)
      this.#pending.shift()
    }
  }

  async #finish() {
    const start = performance.now()
    this.#stopped = true
    this.#failure = undefined
    let tailMs = 0
    this.#segments.finish(clip => {
      tailMs = Math.round(clip.length * 1000 / sampleRate)
      this.#pending.push(clip)
    })
    this.#start()
    while (this.#processing) await this.#processing
    this.#controller.signal.throwIfAborted()
    if (this.#failure) throw this.#failure
    const audioMs = Math.round(this.#samples * 1000 / sampleRate)
    log('finish', {
      id: this.id, model: this.#input.model, chunks: this.#chunks, audioMs, tailMs,
      segments: this.#committed.length, passes: this.#passes, firstPartialMs: this.#firstPartialMs ?? null,
      stopToFinalMs: Math.round(performance.now() - start), rtf: audioMs ? Number((this.#inferenceMs / audioMs).toFixed(3)) : 0,
    })
    if (!this.#input.finalize) return this.#committed
    const text = await this.#input.finalize(this.#committed.join(' '), this.#controller.signal)
    this.#controller.signal.throwIfAborted()
    return [text]
  }
}

export { Stream }
