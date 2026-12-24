import type { Replacement } from './contract'

const STOP = new Set('a an the and but or so i you he she it we they me my your our is was were be are for to by on in of at do did no yes this that with as not can will would should have had has please zero one two three four five six seven eight nine ten eleven twelve hundred thousand million'.split(' '))
const WORD = /^[\p{L}][\p{L}\p{M}_-]*$/u

function closeSpelling(source: string, term: string) {
  const left = [...source]
  const right = [...term]
  const limit = Math.max(1, Math.floor(Math.max(left.length, right.length) * 0.35))
  if (Math.abs(left.length - right.length) > limit) return false
  const costs = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (const letter of left) {
    let diagonal = costs[0]!
    costs[0] = diagonal + 1
    for (let index = 1; index <= right.length; index++) {
      const above = costs[index]!
      const replace = diagonal + Number(letter !== right[index - 1])
      costs[index] = Math.min(above + 1, costs[index - 1]! + 1, replace)
      diagonal = above
    }
  }
  return costs[right.length]! <= limit
}

function lexical(words: string[]) {
  if (!words.length) return false
  if (words.length > 1 && words.length <= 8 && words.every(word => /^\p{L}$/u.test(word))) return true
  return words.length <= 3 && words.every(word => WORD.test(word) && !STOP.has(word.toLowerCase()))
}

function correction(before: string, after: string): Replacement | undefined {
  const parts = (text: string) => text.trim().split(/\s+/).map(word => word.replace(/[.!?,;:]+$/, ''))
  const left = parts(before)
  const right = parts(after)
  let start = 0
  while (start < left.length && left[start] === right[start]) start++
  while (left.length > start && right.length > start && left.at(-1) === right.at(-1)) {
    left.pop()
    right.pop()
  }
  const from = left.slice(start)
  const to = right.slice(start)
  if (!lexical(from) || !lexical(to)) return
  const source = from.join(' ')
  const term = to.join(' ')
  if (Math.max(source.length, term.length) > 64 || Math.min(source.length, term.length) < 2) return
  const compact = (text: string) => text.replace(/[ _-]/g, '').toLowerCase()
  const original = compact(source)
  const edited = compact(term)
  if (original !== edited && (from.length > 1 || to.length > 1 || !closeSpelling(original, edited))) return
  return { source, term }
}

const TOKEN = /`[^`\n]*`|https?:\/\/\S+|[\w.-]+:[\w./-]+|\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|[\p{L}\p{M}\p{N}_]+(?:[.'’/-][\p{L}\p{M}\p{N}_]+)*|[^\s]/gu
const FILLER = /^(?:u+h+|u+m+|er+m*|h+m{2,})$/i
const STUTTER = /^(?:the|an?|we|it|i|you|she|he|they|my|your|and|to|this|that['’]s|let['’]s)$/i
const INTERNAL_CAPS = /[\p{Ll}\p{N}][\p{Lu}]/u
const TECHNICAL_MARK = /^@|[\p{L}\p{N}][._:/\\][\p{L}\p{N}]/u
const CONSONANT_ACRONYM = /^[BCDFGHJKLMNPQRSTVWXZ]{2,6}$/

function isTechnicalToken(term: string) {
  if (INTERNAL_CAPS.test(term)) return true
  if (TECHNICAL_MARK.test(term)) return true
  if (/\p{L}/u.test(term) && /\p{N}/u.test(term)) return true
  return CONSONANT_ACRONYM.test(term)
}

function cleaner(dictionary: Replacement[], vocabulary: string[]) {
  const terms = new Map<string, string>()
  let longest = 1
  const automatic = vocabulary.filter(isTechnicalToken).map(term => ({ source: term, term }))
  for (const { source, term } of [...dictionary, ...automatic]) {
    const key = source.toLowerCase().replace(/\s+/g, ' ')
    if (!terms.has(key)) terms.set(key, term)
    longest = Math.max(longest, key.match(TOKEN)?.length ?? 1)
  }
  return (text: string) => {
    const tokens = [...text.matchAll(TOKEN)]
    let output = ''
    let previous = ''
    let end = 0
    for (let i = 0; i < tokens.length; i++) {
      const current = tokens[i]!
      let word = current[0]
      if (FILLER.test(word)) {
        if (!output || /[.!?]/.test(previous)) {
          while (/^[,;:.!?]$/.test(tokens[i + 1]?.[0] ?? '')) i++
        } else if (tokens[i + 1]?.[0] === ',') i++
        else if (previous === ',') {
          output = output.slice(0, -1)
          previous = ''
        }
        continue
      }
      if (STUTTER.test(word) && previous.toLowerCase() === word.toLowerCase()) continue
      for (let size = Math.min(longest, tokens.length - i); size > 0; size--) {
        const last = tokens[i + size - 1]!
        const key = text.slice(current.index, last.index + last[0].length).toLowerCase()
        const replacement = terms.get(size === 1 ? key : key.replace(/\s+/g, ' '))
        if (!replacement) continue
        word = replacement
        i += size - 1
        break
      }
      const gap = text.slice(end, current.index)
      const touching = /^[,;:.!?%)\]}]$/.test(word) || /^[([{]$/.test(previous)
      const afterPunctuation = /^[,;:!?]$/.test(previous) && /^[\p{L}\p{N}]/u.test(word)
      if (output && !touching && (gap || afterPunctuation)) output += gap.includes('\n') ? '\n' : ' '
      output += word
      previous = word
      end = tokens[i]!.index + tokens[i]![0].length
    }
    return /^[,;:.!?\s]*$/.test(output) ? '' : output
  }
}

export { cleaner, correction }
