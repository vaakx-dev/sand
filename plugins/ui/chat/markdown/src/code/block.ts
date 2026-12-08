import type { Kit } from '@sand/ui-kit/contract'
import { tildeHome } from '@sand/util'
import { appendChild, div, sig, span } from '@vaakx-dev/vrui'
import { indentOf } from '../blocks/rules'
import type { CodeRenderer, StreamingCode } from '../contract'
import { highlight } from './highlight'

const fingerprint = (value: string) => {
  let hash = 0
  for (let index = 0; index < value.length; index++) hash = (Math.imul(hash, 31) + value.charCodeAt(index)) | 0
  return `${value.length}:${(hash >>> 0).toString(36)}`
}

const notYet = () => ''

export const codeBlock = (kit: Kit, code: string, language: string) =>
  kit.ownedByNode(() => div({ class: 'mb-3 last:mb-0', 'data-code': fingerprint(code) }, kit.codeBlock({ copy: () => code, language, class: 'whitespace-pre' }, highlight(tildeHome(code), language))))

export const renderedCode = (renderer: CodeRenderer, code: string) => div({ class: 'mb-3 last:mb-0' }, renderer.render(code))

export const streamingCodeBlock = (kit: Kit, code: string, language = '') =>
  kit.ownedByNode(() => div({ class: 'mb-3 last:mb-0', 'data-code': 'streaming' }, kit.codeBlock({ copy: notYet, language, class: 'whitespace-pre' }, tildeHome(code))))

export interface LiveCodeBlock extends StreamingCode {
  at(source: string): void
}

export const liveCodeBlock = (kit: Kit, language: string, indent: number, closing: RegExp, initialLines: string[]): LiveCodeBlock => {
  const lines = span()
  const tail = sig('')
  const node = kit.ownedByNode(() =>
    div({ class: 'mb-3 last:mb-0', 'data-code': 'streaming-live' }, kit.codeBlock({ copy: notYet, language, class: 'whitespace-pre' }, lines, span(tail))),
  )
  let consumed = ''
  let lineBuf = initialLines.at(-1) ?? ''
  let lineDedented = true

  const dedent = (rawLine: string) => {
    const expanded = rawLine.replaceAll('\t', '    ')
    return expanded.slice(Math.min(indent, indentOf(expanded)))
  }

  const insertLine = (line: string) => {
    appendChild(lines, highlight(tildeHome(line), language))
    appendChild(lines, '\n')
  }

  for (let index = 0; index < initialLines.length - 1; index++) insertLine(initialLines[index]!)
  tail.set(tildeHome(lineBuf))

  return {
    node,
    at(source: string) {
      consumed = source
    },
    append(source: string) {
      if (source.length < consumed.length || !source.startsWith(consumed)) return false
      const delta = source.slice(consumed.length)
      if (!delta) return true
      if (delta.includes('\r')) return false
      consumed = source
      if (!delta.includes('\n')) {
        lineBuf += delta
        if (closing.test(lineBuf.replaceAll('\t', '    '))) return false
        tail.set(tildeHome(lineDedented ? lineBuf.replaceAll('\t', '    ') : dedent(lineBuf)))
        return true
      }
      const parts = (lineBuf + delta).split('\n')
      for (let index = 0; index < parts.length - 1; index++) {
        const rawLine = parts[index]!
        if (closing.test(rawLine.replaceAll('\t', '    '))) return false
        insertLine(index === 0 && lineDedented ? rawLine.replaceAll('\t', '    ') : dedent(rawLine))
      }
      lineBuf = parts[parts.length - 1]!
      lineDedented = false
      if (closing.test(lineBuf.replaceAll('\t', '    '))) return false
      tail.set(tildeHome(dedent(lineBuf)))
      return true
    },
  }
}
