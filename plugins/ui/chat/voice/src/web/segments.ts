import { sampleRate } from '../audio'
import { overlapSamples } from '../boundary'

const WAV_HEADER_BYTES = 44
const FRAME = sampleRate / 50
const PAUSE = 15 * FRAME
const SEEK = 18 * sampleRate
const LIMIT = 24 * sampleRate
const PADDING = sampleRate * 0.16

function audible(value: number) {
  return Math.abs(value) >= 0.001
}

const writeText = (view: DataView, at: number, text: string) => [...text].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)))

const wavOf = (samples: Float32Array, padding = 0) => {
  const size = (samples.length + padding * 2) * 2
  const view = new DataView(new ArrayBuffer(WAV_HEADER_BYTES + size))
  writeText(view, 0, 'RIFF')
  view.setUint32(4, 36 + size, true)
  writeText(view, 8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(view, 36, 'data')
  view.setUint32(40, size, true)
  samples.forEach((sample, index) => view.setInt16(WAV_HEADER_BYTES + (index + padding) * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true))
  return new Blob([view.buffer], { type: 'audio/wav' })
}

interface Preview {
  audio: Blob
  sealed: boolean
  end: number
}

const previewOf = (samples: Float32Array, from: number): Preview | undefined => {
  if (samples.length - from < sampleRate / 2) return
  const first = samples.subarray(from).findIndex(audible)
  if (first === -1) return
  from += Math.max(0, first - PADDING)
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

function rms(frame: Float32Array) {
  return Math.sqrt(frame.reduce((sum, value) => sum + value * value, 0) / frame.length)
}

class Segments {
  readonly #samples = new Float32Array(LIMIT)
  readonly #roll: (clip: Blob | undefined, overlap: boolean) => void
  #length = 0
  #quiet = 0
  #speech = 0
  #overlap = 0

  constructor(roll: (clip: Blob | undefined, overlap: boolean) => void) {
    this.#roll = roll
  }

  append(input: Float32Array) {
    let offset = 0
    while (offset < input.length) {
      const count = Math.min(FRAME - this.#length % FRAME, input.length - offset)
      this.#samples.set(input.subarray(offset, offset + count), this.#length)
      this.#length += count
      offset += count
      if (this.#length % FRAME) continue
      const energy = rms(this.#samples.subarray(this.#length - FRAME, this.#length))
      this.#speech += (energy - this.#speech) * (energy > this.#speech ? 0.1 : 0.01)
      if (this.#length < SEEK) continue
      this.#quiet = energy < Math.max(0.006, this.#speech * 0.25) ? this.#quiet + FRAME : 0
      if (this.#quiet >= PAUSE) this.#cut(PAUSE / 2, 0)
      else if (this.#length === LIMIT) this.#cut(overlapSamples, overlapSamples)
    }
  }

  preview(from: number) {
    if (this.#length - this.#overlap < sampleRate / 2) return
    if (this.#overlap && !this.#samples.subarray(this.#overlap, this.#length).some(audible)) return
    return previewOf(this.#samples.subarray(0, this.#length), from)
  }

  finish() {
    return this.#clip(this.#length)
  }

  #clip(end: number) {
    const fresh = this.#samples.subarray(this.#overlap, end)
    if (!fresh.some(audible)) return
    return wavOf(this.#samples.subarray(0, end), PADDING)
  }

  #cut(retain: number, overlap: number) {
    const start = this.#length - retain
    const clip = this.#clip(start + overlap)
    this.#samples.copyWithin(0, start, this.#length)
    this.#length = retain
    this.#overlap = overlap
    this.#quiet = 0
    this.#roll(clip, overlap > 0)
  }
}

export { Segments, previewOf, rms }
