import type { ComposerView } from '@sand/composer/contract'
import { onInterval, sig } from '@sand/reactive'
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

function session({ model, warn, capture = record }: Options) {
  const phase = sig<Phase>('idle')
  const since = sig<number | undefined>(undefined)
  const level = sig(0)
  let controller: AbortController | undefined
  let finishTake: (() => Promise<boolean>) | undefined
  let cancelDraft: (() => void) | undefined

  function reset() {
    controller?.abort()
    controller = undefined
    finishTake = undefined
    cancelDraft = undefined
    since.set(undefined)
    level.set(0)
    phase.set('idle')
  }

  function discard() {
    cancelDraft?.()
    reset()
  }

  function finish() {
    return finishTake?.() ?? Promise.resolve(false)
  }

  async function start(here: ComposerView, destination: 'local' | 'cloud') {
    if (phase.get() !== 'idle') return
    phase.set('starting')
    controller = new AbortController()
    const { signal } = controller
    try {
      here.beforeSend(async () => {
        if (phase.get() !== 'starting') return finish()
        reset()
        return true
      }, signal)
      const target = await here.beginDictation()
      if (signal.aborted) return target.release()
      cancelDraft = target.cancel
      signal.addEventListener('abort', () => target.release(), { once: true })
      const local = destination === 'local'
      if (local) void model.warm().catch(() => undefined)
      const transcript = new Transcript({ model, target, destination, signal, warn })
      const recording = await capture({
        signal,
        roll: (clip, overlap) => transcript.roll(clip, overlap),
        level: value => level.set(value),
        interrupted(reason) {
          if (signal.aborted || phase.get() !== 'recording') return
          warn(reason)
          void finish()
        },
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
            transcript.roll(clip, false)
          }
          await transcript.finish()
          if (signal.aborted) return false
          reset()
          return true
        } catch (error) {
          if (signal.aborted) return false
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
      reset()
      warn("Couldn't start the microphone", errorMessage(error))
    }
  }

  return { phase, since, level, start, finish, discard }
}

export { session, type Phase }
