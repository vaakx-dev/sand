import type { AndroidApp } from '@sand/devices-contract'
import { listen, onTimeout } from '@sand/reactive'
import type { Capture, Recording } from './recorder'

function frame(pcm: string) {
  const bytes = atob(pcm)
  if (!bytes.length || bytes.length % 2 || bytes.length > 4096) throw new Error('Invalid audio frame')
  const samples = new Float32Array(bytes.length / 2)
  let energy = 0
  for (let i = 0; i < samples.length; i++) {
    const word = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8)
    const value = (word >= 32768 ? word - 65536 : word) / 32768
    samples[i] = value
    energy += value * value
  }
  return { samples, level: Math.min(1, Math.sqrt(energy / samples.length) * 8) }
}

async function androidRecording(app: AndroidApp, capture: Capture): Promise<Recording> {
  const { signal } = capture
  signal.throwIfAborted()
  const id = crypto.randomUUID()
  const ready = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<void>()
  let state: 'starting' | 'live' | 'stopping' | 'closed' = 'starting'
  let clear: () => void

  function close(reason?: string, cancel = false) {
    const previous = state
    if (previous === 'closed') return
    state = 'closed'
    clear()
    off()
    removeAbort()
    removeHide?.()
    if (cancel) app.send({ kind: 'voice-cancel', id })
    if (previous === 'starting') ready.reject(signal.reason ?? new Error(reason ?? 'Recording cancelled.'))
    stopped.resolve()
    if (reason && previous !== 'starting') capture.interrupted(reason)
  }

  const cancel = () => close(undefined, true)
  const removeAbort = listen(signal, 'abort', cancel)
  const removeHide = typeof window === 'undefined' ? undefined : listen(window, 'pagehide', cancel)
  const off = app.on(reply => {
    if (!('id' in reply) || reply.id !== id) return
    switch (reply.kind) {
      case 'voice-ready':
        if (state !== 'starting') return
        clear()
        state = 'live'
        ready.resolve()
        break
      case 'voice-frame':
        if (state === 'starting') return
        try {
          const { samples, level } = frame(reply.pcm)
          capture.append(samples)
          capture.level(level)
        } catch {
          close('Could not read microphone audio.', true)
        }
        break
      case 'voice-error':
        close(reply.reason)
        break
      case 'voice-stopped':
        close(state === 'stopping' ? undefined : 'Microphone interrupted.')
    }
  })
  clear = onTimeout(() => close('Microphone did not start.', true), 60_000)
  try {
    app.send({ kind: 'voice-start', id })
    await ready.promise
  } catch (error) {
    cancel()
    throw error
  }
  return {
    cancel,
    finish() {
      if (state === 'live') {
        state = 'stopping'
        clear = onTimeout(() => close('Microphone did not stop.', true), 5000)
        app.send({ kind: 'voice-stop', id })
      }
      return stopped.promise
    },
  }
}

export { androidRecording }
