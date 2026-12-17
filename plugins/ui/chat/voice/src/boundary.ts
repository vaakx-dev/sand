import { sampleRate } from './audio'

const overlapSamples = sampleRate * 0.8

function afterOverlap(previous: string, text: string) {
  const words = (value: string) => [...value.matchAll(/[\p{L}\p{M}\p{N}]+/gu)]
  const left = words(previous).slice(-6)
  const right = words(text)
  for (let count = Math.min(left.length, right.length); count > 0; count--) {
    if (left.slice(-count).every((word, index) => word[0].toLowerCase() === right[index]?.[0].toLowerCase())) {
      return text.slice(right[count]?.index ?? text.length)
    }
  }
  return text
}

export { afterOverlap, overlapSamples }
