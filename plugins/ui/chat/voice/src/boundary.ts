import { sampleRate } from './audio'

const overlapSamples = sampleRate * 0.8
const CONTEXT_WORDS = 8

function words(text: string) {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)].map(match => ({
    key: match[0].toLowerCase().replaceAll('’', "'"),
    at: match.index,
  }))
}

function contextTail(text: string) {
  return text.slice(words(text).at(-CONTEXT_WORDS)?.at ?? 0).slice(-512)
}

interface Continuation {
  text: string
  replace?: string
}

function boundary(previous: string, text: string): Continuation {
  const left = words(previous).slice(-CONTEXT_WORDS)
  const right = words(text)
  for (let count = Math.min(left.length, right.length); count >= 2; count--) {
    for (const clipped of [0, 1]) {
      const end = left.length - clipped
      if (count > end) continue
      for (const skip of [0, 1]) {
        if (!left.slice(end - count, end).every((word, index) => word.key === right[index + skip]?.key)) continue
        const next = right[count + skip]
        if (clipped && !next?.key.startsWith(left[end]!.key)) continue
        const rest = text.slice(next?.at ?? text.length)
        if (clipped) return { text: rest, replace: previous.slice(left[end]!.at) }
        return { text: rest }
      }
    }
  }
  return { text }
}

function afterOverlap(previous: string, text: string) {
  const next = boundary(previous, text)
  const prefix = next.replace ? previous.slice(0, -next.replace.length) : previous
  return `${prefix.trimEnd()} ${next.text}`.trim()
}

export { afterOverlap, boundary, contextTail, overlapSamples }
