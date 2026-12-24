import type { AndroidApp } from '@sand/devices-contract'
import { androidRecording } from './android'
import { listen, once, onTimeout } from '@sand/reactive'
import { sampleRate, workletPath } from '../audio'
import { resampler } from './resample'

interface Capture {
  signal: AbortSignal
  level(value: number): void
  interrupted(reason: string): void
  append(samples: Float32Array): void
}

interface Recording {
  finish(): Promise<void>
  cancel(): void
}

const STARTUP_MS = 2000
const TAIL_HANGOVER_MS = 200

function canRecord() {
  return window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof AudioContext === 'function'
}

function microphone(stream: MediaStream) {
  let context: AudioContext | undefined
  try {
    context = new AudioContext({ sampleRate })
    return { context, source: context.createMediaStreamSource(stream) }
  } catch (error) {
    if (context) void context.close()
    if (!(error instanceof RangeError || (error instanceof DOMException && error.name === 'NotSupportedError'))) throw error
  }
  context = new AudioContext()
  try {
    return { context, source: context.createMediaStreamSource(stream) }
  } catch (error) {
    void context.close()
    throw error
  }
}

async function processor(context: AudioContext) {
  await context.audioWorklet.addModule(workletPath)
  return new AudioWorkletNode(context, 'speech', { channelCount: 1, channelCountMode: 'explicit' })
}

function connect({ context, source }: ReturnType<typeof microphone>, node: AudioWorkletNode | undefined, append: (samples: Float32Array) => void, interrupt: () => void, cleanup: (() => void)[]) {
  if (!node) {
    const fallback = context.createScriptProcessor(2048, 1, 1)
    fallback.onaudioprocess = event => append(event.inputBuffer.getChannelData(0))
    cleanup.push(() => {
      fallback.onaudioprocess = null
      fallback.disconnect()
    })
    source.connect(fallback).connect(context.destination)
    return async () => {}
  }
  const drained = Promise.withResolvers<void>()
  node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => data ? append(data) : drained.resolve()
  node.onprocessorerror = interrupt
  cleanup.push(() => {
    drained.resolve()
    node.onprocessorerror = null
    node.port.onmessage = null
    node.port.close()
    node.disconnect()
  })
  source.connect(node).connect(context.destination)
  return async () => {
    const clear = onTimeout(drained.resolve, 500)
    try {
      node.port.postMessage('flush')
      await drained.promise
    } finally {
      clear()
    }
  }
}

async function record(capture: Capture, app?: AndroidApp): Promise<Recording> {
  if (app?.voice) return androidRecording(app, capture)
  const { signal } = capture
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true } })
  const dispose: (() => void)[] = []
  const interrupted = Promise.withResolvers<void>()
  let starting = true
  let stopping = false
  const cleanup = once(() => {
    stopping = true
    interrupted.resolve()
    for (const release of dispose.reverse()) release()
    for (const track of stream.getTracks()) track.stop()
  })
  dispose.push(listen(signal, 'abort', cleanup))
  const interrupt = () => {
    if (stopping) return
    stopping = true
    interrupted.resolve()
    if (!starting) capture.interrupted('Microphone interrupted. Transcribing the audio captured so far.')
  }
  try {
    signal.throwIfAborted()
    const graph = microphone(stream)
    const { context } = graph
    dispose.push(() => void context.close())
    if (typeof context.addEventListener === 'function') {
      dispose.push(listen(context, 'statechange', () => {
        if (!stopping && !signal.aborted && context.state === 'suspended') {
          void context.resume().catch(() => undefined)
        }
      }))
    }
    let meter = 0
    const converter = resampler(context.sampleRate, samples => {
      if (signal.aborted) return
      capture.append(samples)
      meter += samples.length
      if (meter < sampleRate * 0.08) return
      meter = 0
      capture.level(Math.min(1, Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) * 8))
    })
    const node = await processor(context).catch(() => undefined)
    if (signal.aborted) node?.port.close()
    signal.throwIfAborted()
    const flush = connect(graph, node, converter.feed, interrupt, dispose)
    const tracks = stream.getAudioTracks()
    const live = Promise.withResolvers<void>()
    let clearMute: (() => void) | undefined
    dispose.push(() => clearMute?.())
    const check = () => {
      if (tracks.some(track => track.readyState === 'ended')) return interrupt()
      if (tracks.some(track => track.muted)) {
        if (!starting) clearMute ??= onTimeout(interrupt, 1500)
        return
      }
      clearMute?.()
      clearMute = undefined
      live.resolve()
    }
    for (const track of tracks) {
      dispose.push(listen(track, 'mute', check), listen(track, 'unmute', check), listen(track, 'ended', interrupt))
    }
    check()
    const clear = onTimeout(interrupt, STARTUP_MS)
    try {
      await Promise.race([Promise.all([context.resume(), live.promise]), interrupted.promise])
    } finally {
      clear()
    }
    signal.throwIfAborted()
    if (stopping || tracks.some(track => track.muted)) throw new Error('The microphone did not start. Check the audio device and try again.')
    starting = false
    let finished: Promise<void> | undefined
    const finish = async () => {
      const waitTail = !stopping && !signal.aborted
      stopping = true
      try {
        if (waitTail) {
          await new Promise<void>(resolve => {
            const done = once(() => {
              clearTimer()
              clearAbort()
              resolve()
            })
            const clearTimer = onTimeout(done, TAIL_HANGOVER_MS)
            const clearAbort = listen(signal, 'abort', done)
          })
        }
        await flush()
        converter.flush()
      } finally {
        cleanup()
      }
    }
    return {
      finish: () => finished ??= finish(),
      cancel: cleanup,
    }
  } catch (error) {
    cleanup()
    throw error
  }
}

export { canRecord, record, type Capture, type Recording }
