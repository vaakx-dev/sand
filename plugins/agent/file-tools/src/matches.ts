import { clip } from '@sand/util'

const MAX_MATCHES = 5
const PREVIEW_CHARS = 120
const MAX_WORDS = 12

function preview(line: string, number: number) {
  return `${number}: ${clip(line.trimEnd(), PREVIEW_CHARS)}`
}

function matchingLines(content: string, target: string) {
  const examples: string[] = []
  let match = content.indexOf(target)
  let number = 0
  for (const { index, 0: line } of content.matchAll(/[^\n]*(?:\n|$)/g)) {
    number++
    const end = index + line.length
    if (match >= end) continue
    examples.push(preview(line, number))
    if (examples.length === MAX_MATCHES) break
    while (match >= 0 && match < end) match = content.indexOf(target, match + target.length)
    if (match < 0) break
  }
  return examples
}

function nearby(content: string, target: string) {
  const anchor = target.trim().split('\n', 1)[0]!.trim()
  if (!anchor) return []
  const words = [...new Set(anchor.slice(0, PREVIEW_CHARS).match(/[\p{L}\p{N}_]+/gu))].slice(0, MAX_WORDS)
  let best = -1
  let bestNumber = 0
  let score = 0
  let number = 0
  for (const { index, 0: line } of content.matchAll(/[^\n]*(?:\n|$)/g)) {
    number++
    const exact = line.trim() === anchor
    const overlap = exact ? Infinity : words.filter(word => line.includes(word)).length
    if (overlap <= score) continue
    best = index
    bestNumber = number
    score = overlap
    if (exact) break
  }
  if (best < 0) return []
  const start = best > 0 ? content.lastIndexOf('\n', best - 2) + 1 : 0
  const first = Math.max(1, bestNumber - 1)
  return content.slice(start).split('\n', 3).map((line, offset) => preview(line, first + offset))
}

export { matchingLines, nearby }
