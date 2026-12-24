import { sampleRate } from '../audio'

const FRAME = sampleRate / 50
const SILENCE_RMS = 0.0005
const TARGET_RMS = 0.08
const DEFAULT_TRIGGER_RMS = 0.04
const MAX_GAIN = 20
const MAX_BOOSTED_NOISE = 0.012
const MIN_BOOST_SNR = 2.2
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

function frameLevels(pcm: Float32Array) {
  const levels: number[] = []
  for (let offset = 0; offset < pcm.length; offset += FRAME) {
    const { rms } = frameStats(pcm.subarray(offset, Math.min(offset + FRAME, pcm.length)))
    levels.push(rms)
  }
  return levels
}

function speechMetrics(pcm: Float32Array) {
  if (!pcm.length) return { floor: 0, active: 0, snr: 0 }
  const levels = frameLevels(pcm).sort((a, b) => a - b)
  const floor = levels[Math.floor(levels.length * 0.15)] ?? 0
  const active = levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.85))] ?? 0
  const snr = active / Math.max(SILENCE_RMS, floor)
  return { floor, active, snr }
}

function activeSpeechRms(pcm: Float32Array) {
  return speechMetrics(pcm).active
}

function hasSpeech(pcm: Float32Array) {
  const { floor, active, snr } = speechMetrics(pcm)
  if (active < SILENCE_RMS) return false
  if (active >= 0.015) return true
  if (floor >= SILENCE_RMS && snr < MIN_BOOST_SNR) return false
  return active >= 0.0015
}

function softLimit(sample: number) {
  const magnitude = Math.abs(sample)
  if (magnitude <= LIMITER_KNEE) return sample
  const compressed = LIMITER_KNEE + LIMITER_HEADROOM * Math.tanh((magnitude - LIMITER_KNEE) / LIMITER_HEADROOM)
  return sample < 0 ? -compressed : compressed
}

function normalizeSpeech(pcm: Float32Array, triggerRms = DEFAULT_TRIGGER_RMS) {
  if (!pcm.length) return pcm
  const { floor, active, snr } = speechMetrics(pcm)
  if (active < SILENCE_RMS || active >= triggerRms) return pcm
  if (floor >= SILENCE_RMS && snr < MIN_BOOST_SNR) return pcm
  const noiseSafeGain = floor > 0 ? MAX_BOOSTED_NOISE / floor : MAX_GAIN
  const gain = Math.min(MAX_GAIN, TARGET_RMS / active, noiseSafeGain)
  if (gain <= 1.05) return pcm
  const output = new Float32Array(pcm.length)
  for (let index = 0; index < pcm.length; index++) {
    output[index] = softLimit(pcm[index]! * gain)
  }
  return output
}

export { SILENCE_RMS, activeSpeechRms, frameStats, hasSpeech, normalizeSpeech }
