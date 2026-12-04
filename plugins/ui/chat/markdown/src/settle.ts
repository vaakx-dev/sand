import { blockSpans } from './blocks'
import type { NodeOptions, SettledMarkdown } from './contract'
import type { Renderers } from './scope'

const unsafe = /\r|^ {0,3}\[[^\]\n]+\]:/m

export const settleMarkdown = (renderers: Renderers) => (source: string, options: NodeOptions = {}): SettledMarkdown | undefined => {
  if (unsafe.test(source)) return undefined
  const raw = source.split('\n')
  const lines = raw.map(line => line.replaceAll('\t', '    '))
  const spans = blockSpans(lines, { ...renderers, ...options, refs: new Map(), streaming: true })
  const nodes = spans.map(span => span.node)
  const cut = spans.findLastIndex(({ start }, index) => index > 0 && start < lines.length - 1 && (!lines[start - 1]!.trim() || Boolean(spans[index - 1]!.closed)))
  const code = spans.at(-1)?.code
  if (cut < 1) {
    code?.at(source)
    return { length: 0, settled: [], open: nodes, ...(code && { code }) }
  }
  const length = raw.slice(0, spans[cut]!.start).reduce((sum, line) => sum + line.length + 1, 0)
  code?.at(source.slice(length))
  return { length, settled: nodes.slice(0, cut), open: nodes.slice(cut), ...(code && { code }) }
}
