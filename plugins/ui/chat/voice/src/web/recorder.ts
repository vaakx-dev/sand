import { listen, once, onTimeout } from '@sand/reactive'
import { sampleRate, workletPath } from '../audio'
import { resampler } from './resample'
import { rms, Segments } from './segments'

interface Capture {
  signal: AbortSignal
  level(value: number): void
  interrupted(reason: string): void
  roll(clip: Blob | undefined, overlap: boolean): void
}

interface Recording {
  finish(): Promise<Blob | undefined>
  preview: Segments['preview']
  cancel(): void
}

function canRecord() {
  return window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof AudioContext === 'function'
}

async function processor(context: AudioContext) {
  await context.audioWorklet.addModule(workletPath)
  return new AudioWorkletNode(context, 'speech', { channelCount: 1, channelCountMode: 'explicit' })
}

async function connect(context: AudioContext, source: MediaStreamAudioSourceNode, append: (samples: Float32Array) => void, interrupt: () => void) {
  const node = await processor(context).catch(() => undefined)
  if (!node) {
    const fallback = context.createScriptProcessor(256, 1, 1)
    fallback.onaudioprocess = event => append(event.inputBuffer.getChannelData(0))
    source.connect(fallback).connect(context.destination)
    return async () => { fallback.disconnect() }
  }
  const drained = Promise.withResolvers<void>()
  node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => data ? append(data) : drained.resolve()
  node.onprocessorerror = interrupt
  source.connect(node).connect(context.destination)
  return async () => {
    const clear = onTimeout(drained.resolve, 500)
    node.port.postMessage('flush')
    await drained.promise
    clear()
    node.port.close()
    node.disconnect()
  }
}

async function record(capture: Capture): Promise<Recording> {
  const { signal } = capture
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  let context: AudioContext | undefined
  let stopping = false
  const cleanup = once(() => {
    stopping = true
    detach()
    for (const track of stream.getTracks()) track.stop()
    if (context) void context.close()
  })
  const detach = listen(signal, 'abort', cleanup)
  const interrupt = () => {
    if (stopping) return
    stopping = true
    capture.interrupted('Microphone interrupted. Transcribing the audio captured so far.')
  }
  try {
    signal.throwIfAborted()
    let source: MediaStreamAudioSourceNode
    try {
      context = new AudioContext({ sampleRate })
      source = context.createMediaStreamSource(stream)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotSupportedError')) throw error
      if (context) void context.close()
      context = new AudioContext()
      source = context.createMediaStreamSource(stream)
    }
    const segments = new Segments(capture.roll)
    let meter = 0
    const append = (samples: Float32Array) => {
      if (signal.aborted) return
      segments.append(samples)
      meter += samples.length
      if (meter < sampleRate * 0.08) return
      meter = 0
      capture.level(Math.min(1, rms(samples) * 8))
    }
    const converter = resampler(context.sampleRate, append)
    const flush = await connect(context, source, converter.feed, interrupt)
    signal.throwIfAborted()
    await context.resume()
    signal.throwIfAborted()
    for (const track of stream.getAudioTracks()) {
      listen(track, 'mute', interrupt)
      listen(track, 'ended', interrupt)
      if (track.muted || track.readyState === 'ended') throw new Error('The microphone is muted or disconnected.')
    }
    let finished: Promise<Blob | undefined> | undefined
    const finish = async () => {
      stopping = true
      try {
        await flush()
        converter.flush()
        return segments.finish()
      } finally {
        cleanup()
      }
    }
    return {
      finish: () => finished ??= finish(),
      preview: from => segments.preview(from),
      cancel: cleanup,
    }
  } catch (error) {
    cleanup()
    throw error
  }
}

export { canRecord, record, type Recording }
