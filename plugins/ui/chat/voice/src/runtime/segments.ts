import { sampleRate } from '../audio'
import { SILENCE_PEAK, SILENCE_RMS, frameStats, hasSpeech } from './normalize'

const FRAME = sampleRate / 50
const WINDOW_SEEK = 22 * sampleRate
const WINDOW_MAX = 30 * sampleRate
const SEARCH_TAIL = 6 * sampleRate
const PAUSE_FRAMES = 22
const PAUSE_LEAD_IN = Math.round(0.25 * sampleRate)
const FORCED_OVERLAP = Math.round(1.5 * sampleRate)
const FIRST_PREVIEW = Math.round(0.8 * sampleRate)
const PREVIEW_INTERVAL = Math.round(1.5 * sampleRate)
const MIN_NOISE_FLOOR = 0.0003
const MAX_NOISE_FLOOR = 0.015

interface AudioWindow {
  pcm: Float32Array
  overlapped: boolean
}

class Segments {
  readonly #samples = new Float32Array(WINDOW_MAX)
  #length = 0
  #noiseFloor = 0.001
  #quietFrames = 0
  #voiced = false
  #nextOverlapped = false
  #lastPreview = 0

  append(input: Int16Array, commit: (window: AudioWindow) => void) {
    for (const value of input) {
      this.#samples[this.#length++] = value / 32768
      if (this.#length % FRAME) continue
      const { rms, peak } = frameStats(this.#samples.subarray(this.#length - FRAME, this.#length))
      if (rms >= SILENCE_RMS || peak >= SILENCE_PEAK) this.#voiced = true
      this.#updateNoiseFloor(rms)
      const threshold = Math.max(0.0015, this.#noiseFloor * 2.5)
      this.#quietFrames = rms < threshold ? this.#quietFrames + 1 : 0
      if (this.#length >= WINDOW_SEEK && this.#quietFrames >= PAUSE_FRAMES) {
        const cut = Math.max(FRAME, this.#length - PAUSE_LEAD_IN)
        this.#cut(cut, 0, commit)
        continue
      }
      if (this.#length === WINDOW_MAX) {
        const cut = this.#quietPoint()
        this.#cut(cut, Math.min(FORCED_OVERLAP, cut), commit)
      }
    }
  }

  preview() {
    if (!this.#voiced) return
    const next = this.#lastPreview ? this.#lastPreview + PREVIEW_INTERVAL : FIRST_PREVIEW
    if (this.#length < next) return
    this.#lastPreview = this.#length
    return { pcm: this.#samples.slice(0, this.#length), overlapped: this.#nextOverlapped }
  }

  finish(commit: (window: AudioWindow) => void) {
    if (!this.#length) return
    const clip = this.#samples.subarray(0, this.#length)
    if (this.#voiced || hasSpeech(clip)) {
      commit({ pcm: clip.slice(), overlapped: this.#nextOverlapped })
    }
    this.#length = 0
    this.#quietFrames = 0
    this.#voiced = false
    this.#nextOverlapped = false
    this.#lastPreview = 0
  }

  #updateNoiseFloor(rms: number) {
    if (rms < this.#noiseFloor) this.#noiseFloor += (rms - this.#noiseFloor) * 0.2
    else if (rms < this.#noiseFloor * 4) this.#noiseFloor += (rms - this.#noiseFloor) * 0.002
    this.#noiseFloor = Math.max(MIN_NOISE_FLOOR, Math.min(MAX_NOISE_FLOOR, this.#noiseFloor))
  }

  #quietPoint() {
    const start = Math.max(4 * FRAME, WINDOW_MAX - SEARCH_TAIL)
    let best = Infinity
    let point = WINDOW_MAX - 2 * FRAME
    for (let end = WINDOW_MAX; end >= start; end -= FRAME) {
      const { rms } = frameStats(this.#samples.subarray(end - 4 * FRAME, end))
      if (rms >= best) continue
      best = rms
      point = end - 2 * FRAME
    }
    return point
  }

  #cut(end: number, overlap: number, commit: (window: AudioWindow) => void) {
    if (!end) return
    const clip = this.#samples.subarray(0, end)
    const overlapped = this.#nextOverlapped
    if (this.#voiced || hasSpeech(clip)) {
      commit({ pcm: clip.slice(), overlapped })
    }
    const keepFrom = end - overlap
    const tailSpeech = hasSpeech(this.#samples.subarray(end, this.#length))
    this.#samples.copyWithin(0, keepFrom, this.#length)
    this.#length -= keepFrom
    this.#nextOverlapped = overlap > 0
    this.#voiced = tailSpeech
    this.#quietFrames = Math.min(Math.floor(this.#length / FRAME), this.#quietFrames)
    this.#lastPreview = 0
  }
}

export { Segments, WINDOW_MAX, WINDOW_SEEK, type AudioWindow }
