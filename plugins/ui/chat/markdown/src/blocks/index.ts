import { codeBlock, liveCodeBlock, renderedCode, streamingCodeBlock, type LiveCodeBlock } from '../code/block'
import { inline } from '../inline'
import { displayMath, mathBlock } from '../math/block'
import { blockquote, heading, paragraph, thematicBreak } from '../nodes'
import type { Scope } from '../scope'
import { parseList } from './list'
import { closingFence, fence, heading as atx, indentOf, listMarker, quote, rule, setext, startsBlock } from './rules'
import { isTableStart, parseTable } from './table'

interface Block {
  node: Node
  next: number
  rest?: string
  closed?: boolean
  code?: LiveCodeBlock
}

type Parser = (lines: string[], start: number, scope: Scope) => Block | undefined

const titled = (level: number, content: string, scope: Scope) => heading(level, inline(content, scope), scope.size)

const finishedCode = (scope: Scope, language: string, code: string) => {
  const renderer = scope.code(language)
  if (renderer) return renderedCode(renderer, code)
  const fallback = codeBlock(scope.codeView, code, language)
  void scope.loadCode?.(language.toLowerCase())?.then(() => {
    const loaded = scope.code(language)
    if (loaded && fallback.isConnected) fallback.replaceWith(renderedCode(loaded, code))
  })
  return fallback
}

const fenced: Parser = (lines, start, scope) => {
  const open = fence.exec(lines[start]!)
  if (!open) return undefined
  const [, indent = '', marker = ''] = open
  const closing = closingFence(marker)
  const body: string[] = []
  let index = start + 1
  while (index < lines.length && !closing.test(lines[index]!)) {
    const line = lines[index++]!
    body.push(line.slice(Math.min(indent.length, indentOf(line))))
  }
  const code = body.join('\n')
  const language = open[3] ?? ''
  const next = index + 1
  if (scope.streaming && index >= lines.length) {
    if (start < lines.length - 1) {
      const live = liveCodeBlock(scope.codeView, language, indent.length, closing, body)
      return { node: live.node, next, code: live }
    }
    return { node: streamingCodeBlock(scope.codeView, code, language), next }
  }
  if (language === 'math') return { node: displayMath(scope, code), next, closed: index < lines.length }
  return { node: finishedCode(scope, language, code), next, closed: index < lines.length }
}

const atxHeading: Parser = (lines, start, scope) => {
  const match = atx.exec(lines[start]!)
  return match ? { node: titled(match[1]!.length, match[2] ?? '', scope), next: start + 1, closed: true } : undefined
}

const ruled: Parser = (lines, start) => (rule.test(lines[start]!) ? { node: thematicBreak(), next: start + 1, closed: true } : undefined)

const table: Parser = (lines, start, scope) => {
  if (!isTableStart(lines, start, scope)) return undefined
  const block = parseTable(lines, start, scope)
  if (scope.streaming) {
    const divider = lines[start + 1]
    block.node.querySelectorAll('tbody > tr').forEach((row, index) => {
      Object.assign(row, { proseKey: divider + '\n' + lines[start + 2 + index] })
    })
  }
  return block
}

const list: Parser = (lines, start, scope) => {
  const marker = listMarker(lines[start]!)
  if (!marker || marker.indent >= 4) return undefined
  const block = parseList(lines, start, scope, parseBlocks)
  if (scope.streaming && block.node.children.length === block.next - start) {
    for (const [index, item] of Array.from(block.node.children).entries()) Object.assign(item, { proseKey: lines[start + index] })
  }
  return block
}

const quoted: Parser = (lines, start, scope) => {
  if (!quote.test(lines[start]!)) return undefined
  const body: string[] = []
  let index = start
  while (index < lines.length) {
    const line = lines[index]!
    if (quote.test(line)) body.push(line.replace(quote, ''))
    else if (line.trim() && body.at(-1)?.trim() && !startsBlock(line, scope)) body.push(line)
    else break
    index++
  }
  return { node: blockquote(parseBlocks(body, scope)), next: index }
}

const indentedCode: Parser = (lines, start, { codeView }) => {
  if (indentOf(lines[start]!) < 4) return undefined
  const body: string[] = []
  let index = start
  while (index < lines.length && (!lines[index]!.trim() || indentOf(lines[index]!) >= 4)) body.push(lines[index++]!.slice(4))
  while (body.at(-1) === '') body.pop()
  return { node: codeBlock(codeView, body.join('\n'), ''), next: index }
}

const plain: Parser = (lines, start, scope) => {
  const body = [lines[start]!.trimStart()]
  let index = start + 1
  while (index < lines.length) {
    const line = lines[index]!
    if (!line.trim()) break
    const underline = setext.exec(line)
    if (underline) return { node: titled(underline[1]!.startsWith('=') ? 1 : 2, body.join('\n').trim(), scope), next: index + 1 }
    if (startsBlock(line, scope) || isTableStart(lines, index, scope)) break
    body.push(line.trimStart())
    index++
  }
  const text = body.join('\n').trimEnd()
  return { node: paragraph(inline(text, scope)), next: index }
}

const parsers: Parser[] = [fenced, mathBlock, atxHeading, ruled, table, list, quoted, indentedCode, plain]

export interface Span {
  node: Node
  start: number
  closed?: boolean
  code?: LiveCodeBlock
}

export const blockSpans = (source: string[], scope: Scope): Span[] => {
  const spans: Span[] = []
  let lines = source
  let index = 0
  while (index < lines.length) {
    if (!lines[index]!.trim()) {
      index++
      continue
    }
    for (const parser of parsers) {
      const block = parser(lines, index, scope)
      if (!block) continue
      spans.push({ node: block.node, start: index, closed: block.closed, code: block.code })
      if (block.rest) lines = lines.with(block.next, block.rest)
      index = block.next
      break
    }
  }
  return spans
}

export const parseBlocks = (lines: string[], scope: Scope): Node[] => blockSpans(lines, scope).map(span => span.node)
