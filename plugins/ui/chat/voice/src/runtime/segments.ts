import { sampleRate } from '../audio'
import { frameStats, hasSpeech } from './normalize'

const FRAME = sampleRate / 50
const WINDOW_SEEK = 22 * sampleRate
const WINDOW_MAX = 30 * sampleRate
const SEARCH_TAIL = 6 * sampleRate
const PAUSE_FRAMES = 22
const PAUSE_LEAD_IN = 12 * FRAME
const FORCED_OVERLAP = Math.round(1.5 * sampleRate)
const FIRST_PREVIEW = Math.round(0.8 * sampleRate)
const PREVIEW_INTERVAL = Math.round(1.5 * sampleRate)
const MIN_NOISE_FLOOR = 0.0003
const MAX_NOISE_FLOOR = 0.005
const MIN_SPEECH_FLOOR = 0.0015
const MIN_VOICED_FRAMES = 3

interface AudioWindow {
  pcm: Float32Array
  overlapped: boolean
}

class Segments {
  readonly #samples = new Float32Array(WINDOW_MAX)
  #length = 0
  #overlapSamples = 0
  #noiseFloor = 0
  #quietFrames = 0
  #voicedFrames = 0
  #nextOverlapped = false
  #lastPreview = 0

  append(input: Int16Array, commit: (window: AudioWindow) => void) {
    for (const value of input) {
      this.#samples[this.#length++] = value / 32768
      if (this.#length % FRAME) continue
      const { rms } = frameStats(this.#samples.subarray(this.#length - FRAME, this.#length))
      this.#updateNoiseFloor(rms)
      const threshold = this.#speechThreshold()
      if (rms >= threshold) {
        this.#voicedFrames++
        this.#quietFrames = 0
      } else {
        this.#quietFrames++
      }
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
    if (this.#voicedFrames < MIN_VOICED_FRAMES) return
    const next = this.#lastPreview ? this.#lastPreview + PREVIEW_INTERVAL : FIRST_PREVIEW
    if (this.#length < next) return
    this.#lastPreview = this.#length
    return { pcm: this.#samples.slice(0, this.#length), overlapped: this.#nextOverlapped }
  }

  finish(commit: (window: AudioWindow) => void) {
    if (!this.#length) return
    const remainder = this.#length % FRAME
    if (remainder && this.#voicedFrames < MIN_VOICED_FRAMES) {
      const { rms } = frameStats(this.#samples.subarray(this.#length - remainder, this.#length))
      if (rms >= this.#speechThreshold()) this.#voicedFrames++
    }
    const fresh = this.#samples.subarray(this.#overlapSamples, this.#length)
    const shortClip = this.#length < MIN_VOICED_FRAMES * FRAME && this.#voicedFrames > 0
    if (this.#voicedFrames >= MIN_VOICED_FRAMES || shortClip || hasSpeech(fresh)) {
      commit({ pcm: this.#samples.slice(0, this.#length), overlapped: this.#nextOverlapped })
    }
    this.#length = 0
    this.#overlapSamples = 0
    this.#quietFrames = 0
    this.#voicedFrames = 0
    this.#nextOverlapped = false
    this.#lastPreview = 0
  }

  #speechThreshold() {
    const floor = this.#noiseFloor || MIN_NOISE_FLOOR
    return Math.max(MIN_SPEECH_FLOOR, floor * 2.5)
  }

  #updateNoiseFloor(rms: number) {
    if (!this.#noiseFloor) {
      this.#noiseFloor = Math.max(MIN_NOISE_FLOOR, Math.min(MAX_NOISE_FLOOR, rms))
      return
    }
    if (rms < this.#noiseFloor) this.#noiseFloor += (rms - this.#noiseFloor) * 0.2
    else if (rms < this.#noiseFloor * 2.2) this.#noiseFloor += (rms - this.#noiseFloor) * 0.01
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

  #countVoiced(samples: Float32Array) {
    const threshold = this.#speechThreshold()
    let count = 0
    for (let offset = 0; offset + FRAME <= samples.length; offset += FRAME) {
      if (frameStats(samples.subarray(offset, offset + FRAME)).rms >= threshold) count++
    }
    return count
  }

  #cut(end: number, overlap: number, commit: (window: AudioWindow) => void) {
    if (!end) return
    const overlapped = this.#nextOverlapped
    const fresh = this.#samples.subarray(this.#overlapSamples, end)
    if (this.#voicedFrames >= MIN_VOICED_FRAMES || hasSpeech(fresh)) {
      commit({ pcm: this.#samples.slice(0, end), overlapped })
    }
    const keepFrom = end - overlap
    const tailVoiced = this.#countVoiced(this.#samples.subarray(end, this.#length))
    this.#samples.copyWithin(0, keepFrom, this.#length)
    this.#length -= keepFrom
    this.#overlapSamples = overlap
    this.#nextOverlapped = overlap > 0
    this.#voicedFrames = tailVoiced
    this.#quietFrames = Math.min(Math.floor(this.#length / FRAME), this.#quietFrames)
    this.#lastPreview = 0
  }
}

export { Segments, WINDOW_MAX, WINDOW_SEEK, type AudioWindow }
