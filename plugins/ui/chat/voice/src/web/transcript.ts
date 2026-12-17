import type { Dictation } from '@sand/composer/contract'
import { errorMessage } from '@sand/util'
import { boundary, contextTail } from '../boundary'
import type { VoiceModel } from './model'
import type { Recording } from './recorder'

interface Input {
  interrupt(reason: string): void
  target: Dictation
  destination: 'local' | 'cloud'
  model: Pick<VoiceModel, 'transcribe'>
  signal: AbortSignal
  warn(title: string, detail?: string): void
}

interface Segment {
  overlap: boolean
  preview: string
  clip?: Blob
  final?: string
}

function continuation(previous: string, part: Segment) {
  const text = part.final ?? part.preview
  return part.overlap ? boundary(previous, text) : { text }
}

class Transcript {
  readonly #input: Input
  readonly #pending: Segment[] = []
  #previous = ''
  #current: Segment = { preview: '', overlap: false }
  #from = 0
  #prefix = ''
  #preview: AbortController | undefined
  #running: Promise<void> | undefined
  #failure: Error | undefined

  constructor(input: Input) {
    this.#input = input
  }

  #finishing = false

  async preview(recording: Recording) {
    if (this.#preview || this.#pending.length || this.#finishing) return
    const clip = recording.preview(this.#from)
    if (!clip) return
    const controller = new AbortController()
    this.#preview = controller
    try {
      const text = await this.#input.model.transcribe(clip.audio, 'local', true, controller.signal)
      if (controller.signal.aborted || !text) return
      this.#current.preview = `${this.#prefix} ${text}`.trim()
      const { text: visible } = continuation(this.#previous, this.#current)
      if (visible) this.#input.target.update(visible)
      if (clip.sealed) {
        this.#prefix = this.#current.preview
        this.#from = clip.end
      }
    } finally {
      if (this.#preview === controller) this.#preview = undefined
    }
  }

  stopPreview() {
    this.#preview?.abort()
    this.#preview = undefined
  }

  roll(clip: Blob | undefined, overlap: boolean) {
    this.stopPreview()
    if (clip || this.#current.preview) this.#pending.push({ ...this.#current, clip })
    this.#current = { preview: '', overlap }
    this.#from = 0
    this.#prefix = ''
    if (!this.#failure) this.#start()
    if (!this.#finishing && this.#pending.length >= 4) this.#input.interrupt('Dictation paused because transcription fell behind.')
  }

  async #recognize(part: Segment) {
    const { model, destination, signal, warn } = this.#input
    if (!part.clip) return part.preview
    try {
      const text = await model.transcribe(part.clip, destination, false, signal, destination === 'cloud' ? this.#previous : undefined)
      if (text.trim()) return text.trim()
    } catch (error) {
      if (!part.preview || signal.aborted) throw error
      warn('Kept the live dictation. Check the last words.', errorMessage(error))
    }
    return part.preview
  }

  async #drain() {
    const { signal, target } = this.#input
    while (this.#pending.length && !signal.aborted) {
      const part = this.#pending[0]!
      part.final ??= await this.#recognize(part)
      if (signal.aborted) return
      part.clip = undefined
      const { text, replace } = continuation(this.#previous, part)
      if (text) {
        const committed = target.commit(text, replace)
        if (!committed) throw new Error('Return to the original draft and retry. The selected text must still be intact.')
        if (committed === 'edited') this.#input.warn('Kept your edits instead of replacing them. Check the last words.')
        const prefix = replace ? this.#previous.slice(0, -replace.length) : this.#previous
        this.#previous = contextTail([prefix, text].join(' ').trim())
      } else target.cancel()
      this.#pending.shift()
    }
  }

  #start() {
    this.#running ??= this.#drain().catch(error => {
      if (this.#input.signal.aborted) return
      this.#failure = new Error(errorMessage(error))
      if (!this.#finishing) this.#input.warn('Transcription paused. Stop and retry to recover the recording.', this.#failure.message)
    }).finally(() => {
      this.#running = undefined
      if (this.#pending.length && !this.#failure && !this.#input.signal.aborted) this.#start()
    })
  }

  async finish(clip?: Blob) {
    this.#finishing = true
    this.roll(clip, false)
    await this.#wait()
  }

  async retry() {
    this.#failure = undefined
    this.#start()
    await this.#wait()
  }

  async #wait() {
    while (this.#running) await this.#running
    if (this.#failure) throw this.#failure
  }
}

export { Transcript }
