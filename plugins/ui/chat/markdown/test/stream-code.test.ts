import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Kit } from '@sand/ui-kit/contract'
import type { Renderers } from '../src/scope'

class FakeNode {
  nodeType: number
  nodeName: string
  nodeValue: string | null = null
  parentNode: FakeNode | null = null
  ownerDocument: typeof fakeDocument | null = null
  childNodes: FakeNode[] = []
  attributes = new Map<string, string>()

  constructor(nodeType: number, nodeName: string, value: string | null = null) {
    this.nodeType = nodeType
    this.nodeName = nodeName
    this.nodeValue = value
  }

  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? '') : this.childNodes.map(child => child.textContent).join('')
  }

  set textContent(value: string) {
    if (this.nodeType === 3) {
      this.nodeValue = value
      return
    }
    this.childNodes = value ? [fakeDocument.createTextNode(value)] : []
  }

  get className(): string {
    return this.attributes.get('class') ?? ''
  }

  set className(value: string) {
    this.attributes.set('class', value)
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }

  appendChild<T extends FakeNode>(child: T): T {
    child.parentNode = this
    this.childNodes.push(child)
    return child
  }

  insertBefore<T extends FakeNode>(child: T, reference: FakeNode | null): T {
    child.parentNode = this
    const at = reference ? this.childNodes.indexOf(reference) : -1
    if (at < 0) this.childNodes.push(child)
    else this.childNodes.splice(at, 0, child)
    return child
  }

  queryTag(tag: string): FakeNode[] {
    const found: FakeNode[] = []
    if (this.nodeName === tag) found.push(this)
    for (const child of this.childNodes) found.push(...child.queryTag(tag))
    return found
  }
}

const head = new FakeNode(1, 'HEAD')
const fakeDocument = {
  head,
  createElement: (tag: string) => {
    const node = new FakeNode(1, tag.toUpperCase())
    node.ownerDocument = fakeDocument
    return node
  },
  createTextNode: (text: string) => {
    const node = new FakeNode(3, '#text', text)
    node.ownerDocument = fakeDocument
    return node
  },
}
head.ownerDocument = fakeDocument

let markdownNodes: typeof import('../src/render').markdownNodes
let settleMarkdown: typeof import('../src/settle').settleMarkdown

beforeAll(async () => {
  Object.assign(globalThis, { document: fakeDocument, Node: FakeNode, Element: FakeNode, HTMLElement: FakeNode })
  markdownNodes = (await import('../src/render')).markdownNodes
  settleMarkdown = (await import('../src/settle')).settleMarkdown
})

afterAll(() => {
  for (const name of ['document', 'Node', 'Element', 'HTMLElement']) Reflect.deleteProperty(globalThis, name)
})

const testKit = (): Kit =>
  ({
    ownedByNode: <T extends Node>(build: () => T) => build(),
    codeBlock: (_props: unknown, ...children: (Node | string)[]) => {
      const box = fakeDocument.createElement('div')
      const pre = fakeDocument.createElement('pre')
      for (const child of children.flat()) {
        pre.appendChild(typeof child === 'string' ? fakeDocument.createTextNode(child) : (child as unknown as FakeNode))
      }
      box.appendChild(pre)
      return box as unknown as HTMLElement
    },
  }) as unknown as Kit

const makeMarkdown = () => {
  const renderers: Renderers = {
    kit: testKit(),
    scheme: () => undefined,
    code: () => undefined,
  }
  return {
    nodes: markdownNodes(renderers),
    settle: settleMarkdown(renderers),
  }
}

test('streaming an open fenced code block appends incrementally and highlights completed lines', () => {
  const md = makeMarkdown()
  const intro = 'Intro paragraph.\n\n'
  const lines = Array.from({ length: 200 }, (_, index) => `const value${index} = ${index} // line ${index}`)
  let source = `${intro}\`\`\`ts\n${lines[0]}`

  const settled = md.settle(source)
  expect(settled).toBeDefined()
  expect(settled!.settled.length).toBe(1)
  expect(settled!.code).toBeDefined()

  const code = settled!.code!
  const root = code.node as unknown as FakeNode
  const pre = root.queryTag('PRE')[0]!
  const prefixLength = settled!.length

  for (let index = 1; index < lines.length; index++) {
    source += `\n${lines[index]}`
    expect(code.append(source.slice(prefixLength))).toBe(true)
  }

  expect(pre.queryTag('SPAN').length).toBeGreaterThan(200)
  expect(pre.textContent).toBe(lines.join('\n'))

  source += '\n```'
  expect(code.append(source.slice(prefixLength))).toBe(false)

  const full = md.nodes(source)
  const fullPre = (full[1] as unknown as FakeNode).queryTag('PRE')[0]!
  expect(fullPre.textContent).toBe(lines.join('\n'))
})

test('liveCodeBlock rejects a mid-stream prefix edit so callers fall back to full parse', () => {
  const md = makeMarkdown()
  const source = '```ts\nconst a = 1\nconst b = 2'
  const settled = md.settle(source)
  expect(settled?.code).toBeDefined()
  expect(settled!.code!.append('```ts\nconst x = 999\nconst b = 2\nconst c = 3')).toBe(false)
})

test('closed fenced code block settles immediately before a following paragraph without a blank line', () => {
  const md = makeMarkdown()
  const settled = md.settle('```ts\nconst a = 1\n```\nNext line\nMore')
  expect(settled).toBeDefined()
  expect(settled!.settled.length).toBe(1)
  expect(settled!.length).toBe('```ts\nconst a = 1\n```\n'.length)
})
