import { sampleRate } from '../audio'

const FRAME = sampleRate / 50
const PAUSE = 15 * FRAME
const LIMIT = 14 * sampleRate
const FIRST_PREVIEW = 0.7 * sampleRate
const PREVIEW_INTERVAL = 1.6 * sampleRate

function energy(samples: Float32Array) {
  let sum = 0
  for (const value of samples) sum += value * value
  return Math.sqrt(sum / samples.length)
}

class Segments {
  readonly #samples = new Float32Array(LIMIT)
  #length = 0
  #quiet = 0
  #speech = 0
  #lastPreview = 0
  #lastVoice = 0

  append(input: Int16Array, commit: (clip: Float32Array) => void) {
    for (const value of input) {
      this.#samples[this.#length++] = value / 32768
      if (this.#length % FRAME) continue
      const level = energy(this.#samples.subarray(this.#length - FRAME, this.#length))
      this.#speech += (level - this.#speech) * (level > this.#speech ? 0.1 : 0.01)
      this.#quiet = level < Math.max(0.004, this.#speech * 0.22) ? this.#quiet + FRAME : 0
      if (!this.#quiet) this.#lastVoice = this.#length
      if (this.#quiet >= PAUSE && this.#length >= 2 * sampleRate) this.#cut(this.#length - 8 * FRAME, commit)
      if (this.#length === LIMIT) this.#cut(this.#quietPoint(), commit)
    }
  }

  preview() {
    const next = this.#lastPreview ? this.#lastPreview + PREVIEW_INTERVAL : FIRST_PREVIEW
    if (this.#quiet || this.#length < next) return
    this.#lastPreview = this.#length
    return this.#samples.slice(0, this.#length)
  }

  finish(commit: (clip: Float32Array) => void) {
    this.#cut(this.#length, commit)
  }

  #quietPoint() {
    let best = Infinity
    let point = LIMIT
    for (let end = LIMIT; end >= LIMIT - 4 * sampleRate; end -= FRAME) {
      const level = energy(this.#samples.subarray(end - 4 * FRAME, end))
      if (level >= best) continue
      best = level
      point = end - 2 * FRAME
    }
    return point
  }

  #cut(end: number, commit: (clip: Float32Array) => void) {
    if (!end) return
    const clip = this.#samples.subarray(0, end)
    if (this.#lastVoice || energy(clip) >= 0.004) commit(clip.slice())
    this.#lastVoice = Math.max(0, this.#lastVoice - end)
    this.#samples.copyWithin(0, end, this.#length)
    this.#length -= end
    this.#quiet = Math.min(this.#length, this.#quiet)
    this.#lastPreview = 0
  }
}

export { Segments }
