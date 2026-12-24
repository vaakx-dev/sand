import { sampleRate } from '../audio'

const FRAME = sampleRate / 50
const SILENCE_RMS = 0.0003
const SILENCE_PEAK = 0.0015
const TARGET_RMS = 0.08
const DEFAULT_TRIGGER_RMS = 0.04
const MAX_GAIN = 20
const LIMITER_KNEE = 0.85
const LIMITER_HEADROOM = 0.14

function frameStats(samples: Float32Array) {
  let sum = 0
  let peak = 0
  for (const value of samples) {
    sum += value * value
    const magnitude = Math.abs(value)
    if (magnitude > peak) peak = magnitude
  }
  return { rms: Math.sqrt(sum / samples.length), peak }
}

function hasSpeech(pcm: Float32Array) {
  if (!pcm.length) return false
  for (let offset = 0; offset < pcm.length; offset += FRAME) {
    const { rms, peak } = frameStats(pcm.subarray(offset, Math.min(offset + FRAME, pcm.length)))
    if (rms >= SILENCE_RMS || peak >= SILENCE_PEAK) return true
  }
  return false
}

function activeSpeechRms(pcm: Float32Array) {
  const levels: number[] = []
  for (let offset = 0; offset < pcm.length; offset += FRAME) {
    const { rms, peak } = frameStats(pcm.subarray(offset, Math.min(offset + FRAME, pcm.length)))
    if (rms >= SILENCE_RMS || peak >= SILENCE_PEAK) levels.push(rms)
  }
  if (!levels.length) return 0
  levels.sort((a, b) => a - b)
  const index = Math.min(levels.length - 1, Math.floor(levels.length * 0.85))
  return levels[index]!
}

function softLimit(sample: number) {
  const magnitude = Math.abs(sample)
  if (magnitude <= LIMITER_KNEE) return sample
  const compressed = LIMITER_KNEE + LIMITER_HEADROOM * Math.tanh((magnitude - LIMITER_KNEE) / LIMITER_HEADROOM)
  return sample < 0 ? -compressed : compressed
}

function normalizeSpeech(pcm: Float32Array, triggerRms = DEFAULT_TRIGGER_RMS) {
  if (!pcm.length) return pcm
  const speechRms = activeSpeechRms(pcm)
  if (speechRms < SILENCE_RMS || speechRms >= triggerRms) return pcm
  const gain = Math.min(MAX_GAIN, TARGET_RMS / speechRms)
  if (gain <= 1.05) return pcm
  const output = new Float32Array(pcm.length)
  for (let index = 0; index < pcm.length; index++) {
    output[index] = softLimit(pcm[index]! * gain)
  }
  return output
}

export { SILENCE_PEAK, SILENCE_RMS, activeSpeechRms, frameStats, hasSpeech, normalizeSpeech }
