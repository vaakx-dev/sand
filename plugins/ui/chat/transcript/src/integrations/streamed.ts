import { independentBlocks, type Markdown, type NodeOptions, type StreamingCode } from '@sand/markdown/contract'
import { collectScope, disposeAll, scoped, type Disposer } from '@sand/reactive'
import { morph } from './morph'

interface Build {
  adopted: Node[]
  scope: Disposer[]
}

export const streamedMarkdown = (node: Node, markdown: Markdown, options: NodeOptions) => {
  let prefix = ''
  let count = 0
  let builds: Build[] = []
  let activeCode: StreamingCode | undefined

  const shown = (build: Build) => build.adopted.some(adopted => node.contains(adopted))

  const place = (nodes: Node[], scope: Disposer[], offset: number) => {
    const adopted = morph(node, nodes, offset)
    if (scope.length) builds.push({ adopted, scope })
    if (!builds.length) return
    const hidden = new Set(builds.filter(build => !shown(build)))
    builds = builds.filter(build => !hidden.has(build))
    disposeAll([...hidden].flatMap(build => build.scope))
  }

  const complete = (source: string, offset = 0) => {
    prefix = ''
    count = 0
    activeCode = undefined
    const { value, scope } = collectScope(() => markdown.nodes(source, options))
    place(value, scope, offset)
  }

  const render = (source: string, streaming: boolean) => {
    if (!source.startsWith(prefix)) return complete(source)
    const rest = source.slice(prefix.length)
    if (!streaming) return count && independentBlocks(rest) ? complete(rest, count) : complete(source)
    if (activeCode && activeCode.append(rest)) return
    activeCode = undefined
    const { value: next, scope } = collectScope(() => markdown.settle(rest, options))
    if (!next) {
      disposeAll(scope)
      return complete(source)
    }
    place([...next.settled, ...next.open], scope, count)
    count += next.settled.length
    prefix = source.slice(0, prefix.length + next.length)
    activeCode = next.code && node.contains(next.code.node) ? next.code : undefined
  }

  let frame: number | undefined
  let pending = ''
  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    pending = ''
  }
  scoped(() => {
    cancel()
    disposeAll(builds.flatMap(build => build.scope))
  })
  return (source: string, streaming: boolean) => {
    if (!streaming) {
      cancel()
      return render(source, false)
    }
    pending = source
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      render(pending, true)
    })
  }
}
