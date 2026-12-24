import { errorMessage } from '@sand/util'
import { sampleRate } from '../audio'
import type { PartialText } from '../contract'
import { log } from './log'
import { Segments, type AudioWindow } from './segments'
import { stitch } from './stitch'

interface Recognition {
  id: string
  model: string
  replay?: boolean
  partial(result: PartialText): void
  recognize(pcm: Float32Array, signal: AbortSignal, prompt: string): Promise<string>
  finalize?(text: string, signal: AbortSignal): Promise<string>
  preview?(pcm: Float32Array, signal: AbortSignal, prompt: string): Promise<string>
  cleanPreview?(text: string): string
}

const MAX_PENDING_WINDOWS = 60
const PROMPT_CHARS = 512

function promptTail(text: string) {
  const safe = text.replaceAll('\0', '').trim()
  if (safe.length <= PROMPT_CHARS) return safe
  let start = safe.length - PROMPT_CHARS
  const code = safe.charCodeAt(start)
  if (code >= 0xdc00 && code <= 0xdfff) start++
  const boundary = safe.indexOf(' ', start)
  return (boundary > start ? safe.slice(boundary + 1) : safe.slice(start)).trim()
}

class Stream {
  readonly #input: Recognition
  readonly #segments = new Segments()
  readonly #controller = new AbortController()
  readonly #started = performance.now()
  readonly #pending: AudioWindow[] = []
  #stitched = ''
  #windows = 0
  #chunks = 0
  #samples = 0
  #tailMs = 0
  #inferenceMs = 0
  #passes = 0
  #firstPartialMs: number | undefined
  #processing: Promise<void> | undefined
  #failure: Error | undefined
  #previewAbort: AbortController | undefined
  #previewing = false
  #stopped = false
  #flushed = false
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
    this.#chunks++
    this.#samples += bytes.length / 2
    this.#segments.append(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2), window => {
      if (this.#pending.length >= MAX_PENDING_WINDOWS) throw new Error('Recording exceeded maximum length.')
      this.#abortPreview()
      this.#pending.push(window)
    })
    if (this.#pending.length) {
      this.#start()
      if (this.#input.replay) {
        return this.#processing?.then(() => {
          if (this.#failure) throw this.#failure
          return undefined
        })
      }
      return
    }
    if (this.#input.replay || !this.#input.preview || this.#previewing) return
    const snapshot = this.#segments.preview()
    if (snapshot) void this.#preview(snapshot, this.#input.preview)
  }

  finish(chunks: number) {
    if (chunks !== this.#chunks) throw new Error('The recording is missing audio.')
    this.#finishing ??= this.#finish().finally(() => { this.#finishing = undefined })
    return this.#finishing
  }

  cancel(reason: string) {
    this.#abortPreview()
    this.#controller.abort()
    this.#pending.length = 0
    log('abort', { id: this.id, reason, chunks: this.#chunks })
  }

  #abortPreview() {
    this.#previewAbort?.abort()
    this.#previewAbort = undefined
  }

  #publish(raw: string, committed: boolean) {
    const text = raw && this.#input.cleanPreview ? this.#input.cleanPreview(raw) : raw
    if (!text) return
    this.#firstPartialMs ??= Math.round(performance.now() - this.#started)
    this.#input.partial({ id: this.id, index: 0, text, committed })
  }

  async #preview(snapshot: AudioWindow, preview: NonNullable<Recognition['preview']>) {
    const windowCount = this.#windows
    const previewAbort = new AbortController()
    this.#previewAbort = previewAbort
    this.#previewing = true
    const start = performance.now()
    const signal = AbortSignal.any([this.#controller.signal, previewAbort.signal])
    try {
      this.#passes++
      const raw = await preview(snapshot.pcm, signal, promptTail(this.#stitched))
      if (this.#stopped || signal.aborted || this.#pending.length || windowCount !== this.#windows) return
      if (!raw) return
      const combined = stitch(this.#stitched, raw, snapshot.overlapped)
      if (combined) this.#publish(combined, false)
    } catch (error) {
      if (!signal.aborted && !this.#pending.length && !this.#stopped) {
        log('preview_error', { id: this.id, error: errorMessage(error) })
      }
    } finally {
      this.#inferenceMs += performance.now() - start
      if (this.#previewAbort === previewAbort) this.#previewAbort = undefined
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
      if (this.#pending.length && !this.#failure) this.#start()
    })
  }

  async #drain() {
    const { signal } = this.#controller
    while (this.#pending.length) {
      const next = this.#pending[0]!
      const start = performance.now()
      this.#passes++
      const text = await this.#input.recognize(next.pcm, signal, promptTail(this.#stitched))
      this.#inferenceMs += performance.now() - start
      signal.throwIfAborted()
      this.#windows++
      this.#stitched = stitch(this.#stitched, text, next.overlapped)
      this.#pending.shift()
      if (this.#stitched) this.#publish(this.#stitched, true)
    }
  }

  async #finish() {
    const start = performance.now()
    this.#stopped = true
    this.#failure = undefined
    this.#abortPreview()
    if (!this.#flushed) {
      this.#flushed = true
      this.#segments.finish(window => {
        this.#tailMs = Math.round(window.pcm.length * 1000 / sampleRate)
        this.#pending.push(window)
      })
    }
    this.#start()
    while (this.#processing) await this.#processing
    this.#controller.signal.throwIfAborted()
    if (this.#failure) throw this.#failure
    const audioMs = Math.round(this.#samples * 1000 / sampleRate)
    log('finish', {
      id: this.id, model: this.#input.model, chunks: this.#chunks, audioMs, tailMs: this.#tailMs,
      segments: this.#windows, passes: this.#passes, firstPartialMs: this.#firstPartialMs ?? null,
      stopToFinalMs: Math.round(performance.now() - start), rtf: audioMs ? Number((this.#inferenceMs / audioMs).toFixed(3)) : 0,
    })
    if (!this.#stitched) return []
    if (!this.#input.finalize) return [this.#stitched]
    const text = await this.#input.finalize(this.#stitched, this.#controller.signal)
    this.#controller.signal.throwIfAborted()
    return text ? [text] : []
  }
}

export { Stream, promptTail }
