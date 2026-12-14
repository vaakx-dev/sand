import type { Kit } from '@sand/ui-kit/contract'
import { tildeHome } from '@sand/util'
import { block, codeLines } from '../integrations/dom'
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
  kit.ownedByNode(() => block(kit.codeBlock({ copy: () => code, language, class: 'whitespace-pre' }, highlight(tildeHome(code), language)), fingerprint(code)))

export const renderedCode = (renderer: CodeRenderer, code: string) => block(renderer.render(code))

export const streamingCodeBlock = (kit: Kit, code: string, language = '') =>
  kit.ownedByNode(() => block(kit.codeBlock({ copy: notYet, language, class: 'whitespace-pre' }, tildeHome(code)), 'streaming'))

export interface LiveCodeBlock extends StreamingCode {
  at(source: string): void
}

export const liveCodeBlock = (kit: Kit, language: string, indent: number, closing: RegExp, initialLines: string[]): LiveCodeBlock => {
  const { lines, tail, append, update } = codeLines()
  const node = kit.ownedByNode(() =>
    block(kit.codeBlock({ copy: notYet, language, class: 'whitespace-pre' }, lines, tail), 'streaming-live'),
  )
  let consumed = ''
  let lineBuf = initialLines.at(-1) ?? ''
  let lineDedented = true

  const dedent = (rawLine: string) => {
    const expanded = rawLine.replaceAll('\t', '    ')
    return expanded.slice(Math.min(indent, indentOf(expanded)))
  }

  const insertLine = (line: string) => append(highlight(tildeHome(line), language))

  for (let index = 0; index < initialLines.length - 1; index++) insertLine(initialLines[index]!)
  update(tildeHome(lineBuf))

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
        update(tildeHome(lineDedented ? lineBuf.replaceAll('\t', '    ') : dedent(lineBuf)))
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
      update(tildeHome(dedent(lineBuf)))
      return true
    },
  }
}
