import { sampleRate } from '../audio'

const RADIUS = 32
const PHASES = 128

function kernel(cutoff: number, phase: number) {
  const taps = Float32Array.from({ length: 2 * RADIUS }, (_, index) => {
    const distance = index - RADIUS + 1 - phase / PHASES
    const angle = Math.PI * distance
    const sinc = angle ? Math.sin(cutoff * angle) / angle : cutoff
    return sinc * (1 + Math.cos(angle / RADIUS)) / 2
  })
  const sum = taps.reduce((total, tap) => total + tap, 0)
  return taps.map(tap => tap / sum)
}

function resampler(rate: number, append: (samples: Float32Array) => void) {
  if (rate === sampleRate) return { feed: append, flush() {} }
  const cutoff = Math.min(1, sampleRate / rate) * 0.9
  const kernels = Array.from({ length: PHASES }, (_, phase) => kernel(cutoff, phase))
  let history = new Float32Array(RADIUS - 1)
  let position = 0

  function feed(input: Float32Array) {
    const samples = new Float32Array(history.length + input.length)
    samples.set(history)
    samples.set(input, history.length)
    const available = samples.length - 2 * RADIUS + 1
    const count = Math.ceil((available * sampleRate - position) / rate)
    if (count <= 0) {
      history = samples
      return
    }
    const output = new Float32Array(count)
    for (let index = 0; index < count; index++) {
      const start = Math.floor(position / sampleRate)
      const taps = kernels[Math.floor((position % sampleRate) * PHASES / sampleRate)]!
      let value = 0
      for (let tap = 0; tap < taps.length; tap++) value += samples[start + tap]! * taps[tap]!
      output[index] = value
      position += rate
    }
    history = samples.slice(available)
    position -= available * sampleRate
    append(output)
  }

  return { feed, flush: () => feed(new Float32Array(RADIUS)) }
}

export { resampler }
