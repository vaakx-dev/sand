const WORD_PATTERN = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu
const MAX_SEARCH = 18
const MAX_NEXT_OFFSET = 1
const COMMON_SINGLE = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'been', 'were', 'they', 'them', 'then', 'than', 'what', 'when', 'where', 'will', 'would', 'could', 'should', 'into', 'onto', 'over', 'some', 'more', 'very', 'just', 'like', 'also', 'well', 'only', 'even', 'back', 'down', 'here', 'there', 'your', 'about'])
const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  ten: '10', eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16',
  seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50',
  sixty: '60', seventy: '70', eighty: '80', ninety: '90',
}

const PROMPT_CHARS = 512

function promptTail(text: string) {
  const safe = text.replaceAll('\0', '').trim()
  if (safe.length <= PROMPT_CHARS) return safe
  let start = safe.length - PROMPT_CHARS
  const code = safe.charCodeAt(start)
  if (code >= 0xdc00 && code <= 0xdfff) start++
  const boundary = safe.indexOf(' ', start)
  return (boundary > start ? safe.slice(boundary + 1) : safe.slice(start)).trim()
}

interface WordToken {
  raw: string
  norm: string
  start: number
  end: number
}

interface OverlapMatch {
  prevIndex: number
  nextIndex: number
  matched: number
  score: number
}

function normalizeToken(raw: string) {
  const lowered = raw.toLowerCase().replaceAll('’', "'")
  return NUMBER_WORDS[lowered] ?? lowered
}

function tokenize(text: string): WordToken[] {
  const result: WordToken[] = []
  for (const match of text.matchAll(WORD_PATTERN)) {
    const raw = match[0]
    const start = match.index
    result.push({ raw, norm: normalizeToken(raw), start, end: start + raw.length })
  }
  return result
}

function wordsMatch(left: WordToken, right: WordToken, allowPrefix: boolean) {
  if (left.norm === right.norm) return true
  if (!allowPrefix) return false
  return left.norm.length >= 2 && right.norm.startsWith(left.norm)
}

function findOverlap(prev: WordToken[], next: WordToken[]): OverlapMatch | undefined {
  if (!prev.length || !next.length) return
  const prevStart = Math.max(0, prev.length - MAX_SEARCH)
  const nextLimit = Math.min(next.length, MAX_NEXT_OFFSET + 1)
  let best: OverlapMatch | undefined

  for (const dropEdge of [0, 1]) {
    const prevEnd = prev.length - dropEdge
    if (prevEnd <= prevStart) continue
    for (let nextIndex = 0; nextIndex < nextLimit; nextIndex++) {
      for (let prevIndex = prevStart; prevIndex < prevEnd; prevIndex++) {
        const length = prevEnd - prevIndex
        if (nextIndex + length > next.length) continue
        let matched = 0
        let exact = 0
        for (let offset = 0; offset < length; offset++) {
          const isLast = offset === length - 1 && dropEdge === 0
          const left = prev[prevIndex + offset]!
          const right = next[nextIndex + offset]!
          if (!wordsMatch(left, right, isLast && length >= 2)) break
          matched++
          if (left.norm === right.norm) exact++
        }
        if (matched !== length) continue
        if ((dropEdge === 1 || nextIndex > 0) && exact < 2) continue
        if (length === 1) {
          if (nextIndex > 0 || dropEdge > 0) continue
          const word = prev[prevIndex]!.norm
          if (word.length < 4 || COMMON_SINGLE.has(word)) continue
        }
        const score = exact * 100 + matched * 20 - nextIndex * 25 - dropEdge * 10
        if (!best || score > best.score) best = { prevIndex, nextIndex, matched, score }
      }
    }
  }

  return best
}

function isUpper(char: string) {
  return char === char.toUpperCase() && char !== char.toLowerCase()
}

function isLower(char: string) {
  return char === char.toLowerCase() && char !== char.toUpperCase()
}

function preserveLeadCase(prefix: string, prevRaw: string, nextRaw: string, continuation: string) {
  const firstPrev = prevRaw[0]
  const firstNext = continuation[0]
  if (!firstPrev || !firstNext) return continuation
  const startsSentence = !prefix || /[.!?]\s*$/.test(prefix)
  if (startsSentence && isUpper(firstPrev) && isLower(firstNext)) {
    return firstNext.toUpperCase() + continuation.slice(1)
  }
  const secondNext = nextRaw[1]
  const titleCased = isUpper(firstNext) && (!secondNext || isLower(secondNext))
  if (!startsSentence && isLower(firstPrev) && titleCased && nextRaw !== 'I') {
    return firstNext.toLowerCase() + continuation.slice(1)
  }
  return continuation
}

function stitch(previous: string, next: string, overlapped: boolean) {
  const left = previous.trim()
  const right = next.trim()
  if (!left) return right
  if (!right) return left

  if (overlapped) {
    const prevTokens = tokenize(left)
    const nextTokens = tokenize(right)
    const match = findOverlap(prevTokens, nextTokens)
    if (match) {
      const prevCut = prevTokens[match.prevIndex]!
      const nextStart = nextTokens[match.nextIndex]!
      const prefix = left.slice(0, prevCut.start).trimEnd()
      const tail = preserveLeadCase(prefix, prevCut.raw, nextStart.raw, right.slice(nextStart.start))
      if (!prefix) return tail
      const attached = prevCut.start > 0 && !/\s/.test(left[prevCut.start - 1]!)
      return `${prefix}${attached ? '' : ' '}${tail}`
    }
    if (/[^.]\.$/.test(left) && /^[a-z]/.test(right)) {
      return `${left.slice(0, -1)} ${right}`
    }
  }

  return `${left} ${right}`
}

export { promptTail, stitch }
