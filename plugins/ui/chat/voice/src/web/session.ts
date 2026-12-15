import type { ComposerView, Dictation } from '@sand/composer/contract'
import { onInterval, onTimeout, sig } from '@sand/reactive'
import { errorMessage, joinDisposers } from '@sand/util'
import { maxRecordingMs } from '../contract'
import type { VoiceModel } from './model'
import { record, type Recording } from './recorder'

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'retry'

interface Take {
  signal: AbortSignal
  target: Dictation
  destination: 'local' | 'cloud'
  recording: Recording
  clip?: Blob
  text?: string
}

interface Options {
  model: Pick<VoiceModel, 'transcribe' | 'warm'>
  warn(title: string, detail?: string): void
  capture?: typeof record
}

const joined = (left: string, right: string) => `${left} ${right}`.trim()

const previews = (take: Take, model: Options['model']) => {
  const controller = new AbortController()
  let pending = false
  let from = 0
  let prefix = ''
  const refresh = async () => {
    if (pending || controller.signal.aborted) return
    const clip = take.recording.preview(from)
    if (!clip) return
    pending = true
    try {
      const text = await model.transcribe(clip.audio, 'local', true, controller.signal)
      if (controller.signal.aborted) return
      const next = joined(prefix, text)
      if (text) take.target.update(next)
      if (clip.sealed) {
        prefix = next
        from = clip.end
      }
    } finally {
      pending = false
    }
  }
  const stop = onInterval(() => void refresh().catch(() => undefined), 800)
  return () => {
    controller.abort()
    stop()
  }
}

const session = ({ model, warn, capture = record }: Options) => {
  const phase = sig<Phase>('idle')
  const since = sig<number | undefined>(undefined)
  const level = sig(0)
  let take: Take | undefined
  let stop: (() => void) | undefined
  let controller: AbortController | undefined

  const reset = () => {
    controller?.abort()
    controller = undefined
    stop?.()
    stop = undefined
    take = undefined
    since.set(undefined)
    level.set(0)
    phase.set('idle')
  }

  const end = () => {
    take?.recording.cancel()
    reset()
  }

  const discard = () => {
    take?.target.cancel()
    end()
  }

  const finish = async () => {
    const current = take
    if (!current || phase.get() === 'transcribing') return
    stop?.()
    stop = undefined
    phase.set('transcribing')
    try {
      current.clip ??= await current.recording.finish()
      if (current.signal.aborted) return
      current.text ??= await model.transcribe(current.clip, current.destination, false, current.signal)
      if (current.signal.aborted) return
      if (!current.text) {
        current.text = undefined
        throw new Error('No words heard. Try again or discard the recording.')
      }
      if (!current.target.update(current.text)) throw new Error('Return to the original draft and retry. The selected text must still be intact.')
      reset()
    } catch (error) {
      if (current.signal.aborted) return
      phase.set('retry')
      warn('Recording kept. Retry or discard.', errorMessage(error))
    }
  }

  const start = async (here: ComposerView, destination: Take['destination']) => {
    if (phase.get() !== 'idle') return
    phase.set('starting')
    controller = new AbortController()
    const { signal } = controller
    here.onSend(() => {
      if (phase.get() !== 'retry') end()
    }, signal)
    try {
      const target = await here.beginDictation()
      if (signal.aborted) return target.release()
      signal.addEventListener('abort', () => target.release(), { once: true })
      const local = destination === 'local'
      if (local) void model.warm().catch(() => undefined)
      const recording = await capture({
        signal,
        local,
        level: value => level.set(value),
        interrupted(reason) {
          if (signal.aborted || phase.get() !== 'recording') return
          warn(reason)
          void finish()
        },
      })
      if (signal.aborted) return recording.cancel()
      take = { target, destination, recording, signal }
      phase.set('recording')
      since.set(Date.now())
      stop = joinDisposers(
        onTimeout(() => warn('30 seconds left before dictation stops.'), maxRecordingMs - 30_000),
        onTimeout(() => void finish(), maxRecordingMs),
        local ? previews(take, model) : () => {},
      )
    } catch (error) {
      if (signal.aborted) return
      reset()
      warn("Couldn't start the microphone", errorMessage(error))
    }
  }

  return { phase, since, level, start, finish, discard }
}

export { session, type Phase }
