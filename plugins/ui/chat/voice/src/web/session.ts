import type { ComposerView } from '@sand/composer/contract'
import { onInterval, onTimeout, sig } from '@sand/reactive'
import { errorMessage } from '@sand/util'
import type { VoiceModel } from './model'
import { record, type Recording } from './recorder'
import { Transcript } from './transcript'

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'retry'

interface Options {
  model: Pick<VoiceModel, 'transcribe' | 'warm'>
  warn(title: string, detail?: string): void
  capture?: typeof record
}

const SEND_DEADLINE_MS = 9000

function session({ model, warn, capture = record }: Options) {
  const phase = sig<Phase>('idle')
  const since = sig<number | undefined>(undefined)
  const level = sig(0)
  let finishTake: (() => Promise<boolean>) | undefined
  let cancelTake: (() => void) | undefined

  function discard() {
    cancelTake?.()
  }

  function finish() {
    return finishTake?.() ?? Promise.resolve(false)
  }

  async function start(here: ComposerView, destination: 'local' | 'cloud') {
    if (phase.get() !== 'idle') return
    phase.set('starting')
    const controller = new AbortController()
    const { signal } = controller
    const ended = Promise.withResolvers<boolean>()
    let cancelDraft: (() => void) | undefined
    let submission = new AbortController()
    let sending = false

    function reset(accept: boolean) {
      if (signal.aborted) return
      submission.abort()
      controller.abort()
      finishTake = undefined
      cancelTake = undefined
      since.set(undefined)
      level.set(0)
      phase.set('idle')
      ended.resolve(accept)
    }

    cancelTake = () => {
      cancelDraft?.()
      reset(false)
    }

    function fallback(detail: string) {
      reset(true)
      warn('Could not finish dictation. Using the visible draft.', detail)
    }

    async function prepare() {
      if (phase.get() === 'starting') {
        reset(true)
        return true
      }
      sending = true
      const clear = onTimeout(() => fallback('Transcription took too long.'), SEND_DEADLINE_MS)
      void finish()
      try {
        return await ended.promise
      } finally {
        clear()
      }
    }

    function interrupt(reason: string) {
      if (signal.aborted || phase.get() !== 'recording') return
      warn(reason)
      void finish()
    }

    try {
      here.beforeSend(prepare, submission.signal)
      here.onSend(() => reset(true), signal)
      const target = await here.beginDictation()
      if (signal.aborted) return target.release()
      cancelDraft = target.cancel
      signal.addEventListener('abort', () => target.release(), { once: true })
      const local = destination === 'local'
      if (local) void model.warm().catch(() => undefined)
      const transcript = new Transcript({ model, target, destination, signal, warn, interrupt })
      const recording = await capture({
        signal,
        roll: (clip, overlap) => transcript.roll(clip, overlap),
        level: value => level.set(value),
        interrupted: interrupt,
      })
      if (signal.aborted) return recording.cancel()
      const stop = local ? onInterval(() => void transcript.preview(recording).catch(() => undefined), 800) : undefined
      const stopPreview = () => {
        stop?.()
        transcript.stopPreview()
      }
      signal.addEventListener('abort', () => {
        stopPreview()
        recording.cancel()
      }, { once: true })
      let active: Recording | undefined = recording
      let pending: Promise<boolean> | undefined
      async function finalize() {
        if (submission.signal.aborted) {
          submission = new AbortController()
          here.beforeSend(prepare, submission.signal)
        }
        phase.set('transcribing')
        stopPreview()
        try {
          if (active) {
            const clip = await active.finish().catch(error => {
              if (!signal.aborted) warn('Could not finish the audio. Check the last words.', errorMessage(error))
              return undefined
            })
            if (signal.aborted) return false
            active = undefined
            await transcript.finish(clip)
          } else await transcript.retry()
          if (signal.aborted) return false
          reset(true)
          return true
        } catch (error) {
          if (signal.aborted) return false
          if (sending) {
            fallback(errorMessage(error))
            return true
          }
          submission.abort()
          phase.set('retry')
          warn('Recording kept. Retry or discard.', errorMessage(error))
          return false
        } finally {
          pending = undefined
        }
      }
      finishTake = () => pending ??= finalize()
      phase.set('recording')
      since.set(Date.now())
    } catch (error) {
      if (signal.aborted) return
      reset(false)
      warn("Couldn't start the microphone", errorMessage(error))
    }
  }

  return { phase, since, level, start, finish, discard }
}

export { session, type Phase }
