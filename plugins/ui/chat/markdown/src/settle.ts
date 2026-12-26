import { blockSpans } from './blocks'
import type { LiveCodeBlock } from './code/block'
import { independentBlocks, type NodeOptions, type SettledMarkdown, type StreamingCode } from './contract'
import type { Renderers } from './scope'

const streamingCode = (live: LiveCodeBlock, raw: string): StreamingCode => {
  let normalized = raw.replaceAll('\r\n', '\n')
  live.at(normalized)
  return {
    node: live.node,
    append(source) {
      if (!source.startsWith(raw)) return false
      normalized += source.slice(raw.length).replaceAll('\r\n', '\n')
      raw = source
      return live.append(normalized)
    },
  }
}

export const settleMarkdown = (renderers: Renderers) => (source: string, options: NodeOptions = {}): SettledMarkdown | undefined => {
  if (!independentBlocks(source)) return undefined
  const raw = source.split('\n')
  const lines = raw.map(line => line.replace(/\r$/, '').replaceAll('\t', '    '))
  const spans = blockSpans(lines, { ...renderers, ...options, refs: new Map(), streaming: true })
  const nodes = spans.map(span => span.node)
  const cut = spans.findLastIndex(({ start }, index) => index > 0 && start < lines.length - 1 && (!lines[start - 1]!.trim() || Boolean(spans[index - 1]!.closed)))
  const split = Math.max(cut, 0)
  const length = split ? raw.slice(0, spans[split]!.start).reduce((sum, line) => sum + line.length + 1, 0) : 0
  const live = spans.at(-1)?.code
  return {
    length,
    settled: nodes.slice(0, split),
    open: nodes.slice(split),
    ...(live && { code: streamingCode(live, source.slice(length)) }),
  }
}
