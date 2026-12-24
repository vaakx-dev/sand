import type { ComposerView, Dictation } from '@sand/composer/contract'
import { onTimeout, sig } from '@sand/reactive'
import { errorMessage } from '@sand/util'
import { sampleRate } from '../audio'
import { correction } from '../words'
import { CaptureBuffer, clipParts, clipSampleCount, type Clip, type clips } from './clips'
import type { VoiceModel } from './model'
import { record, type Recording } from './recorder'

const MIN_HINT_SAMPLES = sampleRate / 2
const INACTIVITY_TIMEOUT_MS = 180_000

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'retry'

interface Options {
  model: Partial<Pick<VoiceModel, 'learn'>> & Pick<VoiceModel, 'stream'>
  warn(title: string, detail?: string): void
  capture?: typeof record
  storage?: ReturnType<typeof clips>
}

function session({ model, warn, capture = record, storage }: Options) {
  const phase = sig<Phase>('idle')
  const since = sig<number | undefined>(undefined)
  const level = sig(0)
  const saved = sig<Pick<Clip, 'thread' | 'id'>[]>([])
  const learning = new Map<string, AbortController>()
  let finishTake: (() => Promise<boolean>) | undefined
  let cancelTake: (() => void) | undefined
  let releaseTake: (() => void) | undefined
  let holdReleaseTake: (() => void) | undefined

  const unavailable = (error: unknown) => warn('Could not save voice recovery on this device.', errorMessage(error))
  void storage?.scan().then(rows => saved.set(rows), unavailable)

  function forget(id: string) {
    saved.update(rows => rows.filter(row => row.id !== id))
    void storage?.remove(id).catch(unavailable)
  }

  function watchEdit(here: ComposerView, target: Dictation, thread: string) {
    const span = target.span?.()
    if (!span || !model.learn) return
    const draft = here.text()
    const prefix = draft.slice(0, span.from)
    const suffix = draft.slice(span.to)
    const text = draft.slice(span.from, span.to)
    learning.get(thread)?.abort()
    learning.delete(thread)
    if (learning.size >= 16) {
      const oldest = learning.keys().next().value!
      learning.get(oldest)?.abort()
      learning.delete(oldest)
    }
    const controller = new AbortController()
    learning.set(thread, controller)
    here.onSend(() => {
      controller.abort()
      learning.delete(thread)
      const sent = here.text()
      if (!sent.startsWith(prefix) || !sent.endsWith(suffix)) return
      const edit = correction(text, sent.slice(prefix.length, sent.length - suffix.length))
      if (edit) model.learn?.(edit)
    }, controller.signal)
  }

  function discard() {
    cancelTake?.()
  }

  function finish() {
    return finishTake?.() ?? Promise.resolve(false)
  }

  function releaseHold() {
    holdReleaseTake?.()
  }

  async function start(here: ComposerView, destination: Clip['destination'], recovered?: Clip) {
    if (phase.get() !== 'idle') return
    const conversation = () => here.conversation() ?? ''
    const thread = conversation()
    if (recovered && recovered.thread !== thread) return
    const id = recovered?.id ?? crypto.randomUUID()
    phase.set('starting')
    const controller = new AbortController()
    const { signal } = controller
    let target: Dictation | undefined
    let transport: AbortController | undefined
    let recording: Recording | undefined
    let clip = recovered
    let stream: ReturnType<Options['model']['stream']> | undefined
    let cursor = 0
    let results: string[] | undefined
    let pending: Promise<boolean> | undefined
    let finishingStream = false
    let pendingHoldRelease = false
    let onProgress: (() => void) | undefined
    const buffer = new CaptureBuffer()

    function reset() {
      if (signal.aborted) return
      controller.abort()
      transport?.abort()
      target?.release()
      finishTake = cancelTake = releaseTake = holdReleaseTake = undefined
      since.set(undefined)
      level.set(0)
      phase.set('idle')
    }

    releaseTake = reset
    cancelTake = () => {
      target?.cancel()
      if (clip) forget(id)
      reset()
    }
    holdReleaseTake = () => {
      if (signal.aborted) return
      if (phase.get() === 'starting') {
        pendingHoldRelease = true
        return
      }
      if (phase.get() === 'recording') void finish()
    }

    function interrupt(reason: string) {
      if (signal.aborted || phase.get() !== 'recording') return
      warn(reason)
      void finish()
    }

    function connect() {
      transport = new AbortController()
      const currentTransport = transport
      const segments: string[] = []
      const live = model.stream({
        destination, thread, replay: Boolean(clip), signal: currentTransport.signal, interrupt,
        progress: () => onProgress?.(),
        failed() {
          if (signal.aborted || transport !== currentTransport) return
          if (phase.get() === 'starting' || phase.get() === 'recording' || !finishingStream) {
            currentTransport.abort()
            if (stream === live) stream = undefined
          }
        },
        partial({ index, text }) {
          if (signal.aborted || index > segments.length) return
          segments[index] = text
          target?.update(segments.join(' '))
        },
      })
      return live
    }

    function append(samples: Float32Array) {
      const full = buffer.append(samples)
      stream?.append(samples)
      if (full) interrupt('Recording reached thirty minutes. Start another to continue.')
    }

    async function stop() {
      if (!recording) return
      const current = recording
      recording = undefined
      try {
        await current.finish()
      } finally {
        const parts = buffer.take()
        if (parts && !signal.aborted) {
          clip = { id, at: Date.now(), destination, thread, parts }
          if (storage) await storage.scan(clip).then(rows => { if (!signal.aborted) saved.set(rows) }, unavailable)
        }
      }
    }

    async function recognize() {
      await stop()
      signal.throwIfAborted()
      if (results) return results
      if (!stream && clip) {
        stream = connect()
        for (const part of clipParts(clip)) {
          signal.throwIfAborted()
          await stream.append(part)
        }
      }
      if (!stream) throw new Error('No recording available.')
      finishingStream = true
      try {
        return await stream.finish()
      } finally {
        finishingStream = false
      }
    }

    async function finalize() {
      phase.set('transcribing')
      const aborted = Promise.withResolvers<false>()
      const abort = () => aborted.resolve(false)
      signal.addEventListener('abort', abort, { once: true })
      const expire = () => {
        if (clip) return aborted.reject(new Error('Transcription timed out.'))
        reset()
        warn('Transcription timed out.')
      }
      let clear = onTimeout(expire, INACTIVITY_TIMEOUT_MS)
      onProgress = () => {
        clear()
        clear = onTimeout(expire, INACTIVITY_TIMEOUT_MS)
      }
      try {
        const final = await Promise.race([recognize(), aborted.promise])
        if (!final || signal.aborted) return false
        results = final
        if (!target || conversation() !== thread) throw new Error('Return to the original draft and retry.')
        if (!final.some(text => text.trim()) && clip && clipSampleCount(clip) >= MIN_HINT_SAMPLES) {
          warn('No speech heard. Check your microphone.')
        }
        if (!final.length) target.cancel()
        while (cursor < final.length) {
          const text = final[cursor]!
          if (!text.trim()) {
            target.cancel()
            cursor++
            continue
          }
          const result = target.commit(text)
          if (!result) throw new Error('Return to the original draft and retry. The selected text must still be intact.')
          if (result === 'edited') warn('Kept your edits instead of replacing them. Check the last words.')
          else watchEdit(here, target, thread)
          cursor++
        }
        if (clip) forget(id)
        reset()
        return true
      } catch (error) {
        if (signal.aborted) return false
        if (clip) {
          transport?.abort()
          stream = undefined
        }
        if (!clip && !results && storage) {
          reset()
          warn('Could not record audio.', errorMessage(error))
          return false
        }
        if (clip && saved.get().some(row => row.id === id) && conversation() !== thread) reset()
        else {
          phase.set('retry')
          warn('Could not finish dictation. Retry or discard.', errorMessage(error))
        }
        return false
      } finally {
        onProgress = undefined
        clear()
        signal.removeEventListener('abort', abort)
        pending = undefined
      }
    }

    try {
      here.beforeSend(async () => {
        if (phase.get() !== 'starting') return finish()
        reset()
        return !recovered
      }, signal, draft => target?.savedText?.(draft) ?? draft)
      here.onSend(reset, signal)
      target = await here.beginDictation()
      if (signal.aborted) return target.release()
      if (!recovered) {
        stream = connect()
        recording = await capture({ signal, append, level: value => level.set(value), interrupted: interrupt })
        if (signal.aborted) return recording.cancel()
        signal.addEventListener('abort', recording.cancel, { once: true })
      }
      finishTake = () => pending ??= finalize()
      phase.set('recording')
      since.set(Date.now())
      if (pendingHoldRelease) {
        if (buffer.hasAudio()) void finish()
        else cancelTake?.()
      } else if (recovered) {
        void finish()
      }
    } catch (error) {
      if (signal.aborted) return
      reset()
      warn("Couldn't start dictation", errorMessage(error))
    }
  }

  async function retry(here: ComposerView, id: string) {
    try {
      const clip = await storage?.load(id)
      if (!clip) return forget(id)
      await start(here, clip.destination, clip)
    } catch (error) {
      unavailable(error)
    }
  }

  function dispose() {
    releaseTake?.()
    for (const controller of learning.values()) controller.abort()
    storage?.close()
  }

  return { phase, since, level, start, finish, discard, releaseHold, retry, forget, saved, dispose }
}

export { session, type Phase }
