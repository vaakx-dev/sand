import { listen, once, onInterval } from '@sand/reactive'
import { sampleRate, workletPath } from '../audio'

const WAV_HEADER_BYTES = 44

const canRecord = () => window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder === 'function'

const writeText = (view: DataView, at: number, text: string) => [...text].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)))

const wavOf = (samples: Float32Array) => {
  const view = new DataView(new ArrayBuffer(WAV_HEADER_BYTES + samples.length * 2))
  writeText(view, 0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeText(view, 8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(view, 36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, index) => view.setInt16(WAV_HEADER_BYTES + index * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true))
  return new Blob([view.buffer], { type: 'audio/wav' })
}

const decoded = async (blob: Blob) => new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(await blob.arrayBuffer())

const resampled = async (audio: AudioBuffer) => {
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * sampleRate)), sampleRate)
  const source = offline.createBufferSource()
  source.buffer = audio
  source.connect(offline.destination)
  source.start()
  return (await offline.startRendering()).getChannelData(0)
}

const speechOf = async (recorded: Blob, raw?: Float32Array) => {
  const audio = await decoded(recorded).catch(() => undefined)
  if (raw?.length && (!audio || raw.length >= audio.duration * sampleRate)) return wavOf(raw)
  if (!audio) throw new Error('The browser could not decode this recording.')
  return wavOf(await resampled(audio))
}

interface Capture {
  signal: AbortSignal
  local: boolean
  level(value: number): void
  interrupted(reason: string): void
}

interface Preview {
  audio: Blob
  sealed: boolean
  end: number
}

interface Recording {
  finish(): Promise<Blob>
  preview(from: number): Preview | undefined
  cancel(): void
}

const worklet = async (context: AudioContext) => {
  await context.audioWorklet.addModule(workletPath)
  return new AudioWorkletNode(context, 'speech', { channelCount: 1, channelCountMode: 'explicit' })
}

const previewOf = (samples: Float32Array, from: number): Preview | undefined => {
  if (samples.length - from < sampleRate / 2) return
  const sealed = samples.length - from >= 10 * sampleRate
  let end = samples.length
  if (sealed) {
    let quietest = Infinity
    const block = sampleRate / 10
    for (let start = from + 7 * sampleRate; start < from + 10 * sampleRate; start += block) {
      const energy = samples.subarray(start, start + block).reduce((sum, sample) => sum + sample * sample, 0)
      if (energy >= quietest) continue
      quietest = energy
      end = start + block / 2
    }
  }
  return { audio: wavOf(samples.subarray(from, end)), sealed, end }
}

const monitor = async (stream: MediaStream, capture: Capture) => {
  const context = new AudioContext({ sampleRate })
  const close = () => void context.close()
  try {
    const source = context.createMediaStreamSource(stream)
    const analyser = context.createAnalyser()
    source.connect(analyser)
    const values = new Float32Array(analyser.fftSize)
    const node = capture.local && context.sampleRate === sampleRate ? await worklet(context).catch(() => undefined) : undefined
    let samples = new Float32Array(sampleRate * 10)
    let length = 0
    const append = (data: Float32Array) => {
      if (length + data.length > samples.length) {
        const larger = new Float32Array(samples.length + sampleRate * 30)
        larger.set(samples)
        samples = larger
      }
      samples.set(data, length)
      length += data.length
    }
    if (node) {
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => append(data)
      source.connect(node).connect(context.destination)
    } else if (capture.local && context.sampleRate === sampleRate && context.createScriptProcessor) {
      const fallback = context.createScriptProcessor(2048, 1, 1)
      fallback.onaudioprocess = event => append(event.inputBuffer.getChannelData(0))
      source.connect(fallback).connect(context.destination)
    }
    const meter = onInterval(() => {
      analyser.getFloatTimeDomainData(values)
      const mean = values.reduce((sum, value) => sum + value * value, 0) / values.length
      capture.level(Math.min(1, Math.sqrt(mean) * 8))
    }, 80)
    void context.resume().catch(() => undefined)
    return {
      preview: (from: number) => previewOf(samples.subarray(0, length), from),
      raw: () => samples.subarray(0, length),
      stop() {
        meter()
        node?.port.close()
        close()
      },
    }
  } catch (error) {
    close()
    throw error
  }
}

const record = async (capture: Capture): Promise<Recording> => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  const { signal } = capture
  const release = once(() => stream.getTracks().forEach(track => track.stop()))
  const detach = listen(signal, 'abort', release)
  let audio: Awaited<ReturnType<typeof monitor>> | undefined
  let stopping = false
  const cleanup = once(() => {
    detach()
    audio?.stop()
    release()
  })
  try {
    signal.throwIfAborted()
    audio = await monitor(stream, capture).catch(() => undefined)
    signal.throwIfAborted()
    const recorder = new MediaRecorder(stream)
    const parts: Blob[] = []
    const interrupted = () => {
      if (stopping) return
      stopping = true
      capture.interrupted('Microphone interrupted. Transcribing the audio captured so far.')
    }
    for (const track of stream.getAudioTracks()) {
      listen(track, 'mute', interrupted)
      listen(track, 'ended', interrupted)
      if (track.muted || track.readyState === 'ended') throw new Error('The microphone is muted or disconnected.')
    }
    const stopped = new Promise<Blob>(resolve => {
      listen<BlobEvent>(recorder, 'dataavailable', event => parts.push(event.data))
      listen(recorder, 'error', interrupted)
      listen(recorder, 'stop', () => {
        interrupted()
        cleanup()
        resolve(new Blob(parts, { type: recorder.mimeType }))
      })
    })
    const stop = () => {
      stopping = true
      if (recorder.state !== 'inactive') recorder.stop()
    }
    recorder.start(1000)
    return {
      async finish() {
        stop()
        return speechOf(await stopped, audio?.raw())
      },
      preview: from => audio?.preview(from),
      cancel() {
        stop()
        cleanup()
      },
    }
  } catch (error) {
    cleanup()
    throw error
  }
}

export { canRecord, record, previewOf, type Recording }
