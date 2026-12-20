import type { ComposerView } from '@sand/composer/contract'
import { onTimeout, sig } from '@sand/reactive'
import { errorMessage } from '@sand/util'
import type { VoiceModel } from './model'
import { record } from './recorder'

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'retry'

interface Options {
  model: Pick<VoiceModel, 'stream'>
  warn(title: string, detail?: string): void
  capture?: typeof record
}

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
    let cancelDraft: (() => void) | undefined
    let released = false

    function reset() {
      if (signal.aborted) return
      controller.abort()
      finishTake = undefined
      cancelTake = undefined
      since.set(undefined)
      level.set(0)
      phase.set('idle')
    }

    cancelTake = () => {
      cancelDraft?.()
      reset()
    }
    finishTake = async () => {
      released = true
      return false
    }

    function interrupt(reason: string) {
      if (signal.aborted || phase.get() !== 'recording') return
      warn(reason)
      void finish()
    }

    try {
      here.beforeSend(async () => {
        if (phase.get() !== 'starting') return finish()
        reset()
        return true
      }, signal)
      here.onSend(reset, signal)
      const target = await here.beginDictation()
      if (signal.aborted) return target.release()
      cancelDraft = target.cancel
      signal.addEventListener('abort', () => target.release(), { once: true })
      let cursor = 0
      function commit(text: string) {
        const result = text ? target.commit(text) : true
        if (!result) return false
        if (!text) target.cancel()
        if (result === 'edited') warn('Kept your edits instead of replacing them. Check the last words.')
        cursor++
        return true
      }
      const stream = model.stream({
        destination, signal, interrupt,
        failed(reason) {
          if (signal.aborted) return
          discard()
          warn('Recording stopped. Check the last words.', reason)
        },
        partial({ index, committed, text }) {
          if (signal.aborted || index !== cursor) return
          if (committed) commit(text)
          else target.update(text)
        },
      })
      const recording = await capture({ signal, append: stream.append, level: value => level.set(value), interrupted: interrupt })
      if (signal.aborted) return recording.cancel()
      signal.addEventListener('abort', recording.cancel, { once: true })
      let results: string[] | undefined
      let stopped = false
      let pending: Promise<boolean> | undefined
      async function finalize() {
        phase.set('transcribing')
        const aborted = Promise.withResolvers<false>()
        const abort = () => aborted.resolve(false)
        signal.addEventListener('abort', abort, { once: true })
        const clear = onTimeout(() => {
          discard()
          warn('Transcription timed out. Check the draft before sending.')
        }, 180_000)
        try {
          if (!stopped) {
            await recording.finish()
            stopped = true
          }
          if (signal.aborted) return false
          const final = results ?? await Promise.race([stream.finish(), aborted.promise])
          if (!final || signal.aborted) return false
          results = final
          while (cursor < final.length) {
            if (!commit(final[cursor]!)) throw new Error('Return to the original draft and retry. The selected text must still be intact.')
          }
          reset()
          return true
        } catch (error) {
          if (signal.aborted) return false
          phase.set('retry')
          warn('Could not finish dictation. Retry or discard.', errorMessage(error))
          return false
        } finally {
          clear()
          signal.removeEventListener('abort', abort)
          pending = undefined
        }
      }
      finishTake = () => pending ??= finalize()
      phase.set('recording')
      since.set(Date.now())
      if (released) void finish()
    } catch (error) {
      if (signal.aborted) return
      reset()
      warn("Couldn't start the microphone", errorMessage(error))
    }
  }

  return { phase, since, level, start, finish, discard }
}

export { session, type Phase }
