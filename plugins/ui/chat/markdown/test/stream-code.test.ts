import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Kit } from '@sand/ui-kit/contract'
import type { Renderers } from '../src/scope'
import { parseHTML } from 'linkedom'
import { createElement, type ReactNode } from 'react'
import { highlight } from '../src/code/highlight'
import { codeTemplate } from '../src/integrations/code'
import { markdownNodes } from '../src/render'
import { settleMarkdown } from '../src/settle'

const { document, window } = parseHTML('<html><body></body></html>')
const globals = { document, window, customElements: window.customElements, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement }

beforeAll(() => {
  Object.assign(globalThis, globals)
})

afterAll(async () => {
  document.body.replaceChildren()
  await new Promise<void>(resolve => setImmediate(resolve))
  for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name)
})

const testKit = (): Kit => ({
  codeBlock: (_props: unknown, ...children: ReactNode[]) => createElement('div', null, createElement('span'), createElement('button'), createElement('pre', null, ...children)),
  icon: () => createElement('svg'),
}) as unknown as Kit

const makeMarkdown = (math?: Renderers['math']) => {
  const kit = testKit()
  const renderers: Renderers = {
    kit,
    math,
    codeView: codeTemplate(kit).render,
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
  document.body.appendChild(code.node)
  const pre = document.querySelector('pre')!
  const prefixLength = settled!.length

  for (let index = 1; index < lines.length; index++) {
    source += `\n${lines[index]}`
    expect(code.append(source.slice(prefixLength))).toBe(true)
  }

  expect(pre.querySelectorAll('span').length).toBeGreaterThan(200)
  expect(pre.textContent).toBe(lines.join('\n'))

  source += '\n```'
  expect(code.append(source.slice(prefixLength))).toBe(false)

  const full = md.nodes(source)
  document.body.replaceChildren(...full)
  const fullPre = document.querySelector('pre')!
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

test('CRLF fences keep source offsets and append until math can be typeset', () => {
  const typeset = (tex: string) => document.createTextNode('formula: ' + tex)
  const md = makeMarkdown({ inline: typeset, display: typeset })
  const intro = 'First\r\n\r\n'
  const fence = '```math\r\nx'
  const live = md.settle(intro + fence)!
  expect(live.length).toBe(intro.length)
  expect(live.code!.append(fence + '\r\n+y')).toBe(true)
  expect(live.open[0]!.textContent).toContain('x\n+y')
  expect(live.code!.append(fence + '\r\n+y\r\n```')).toBe(false)
  expect(md.settle(fence + '\r\n+y\r\n```')!.open[0]!.textContent).toBe('formula: x\n+y')
})

test('large patches stay plain text instead of creating a token for every line', () => {
  const patch = '+change\n'.repeat(25_001)
  for (const name of ['diff', 'PATCH']) expect(highlight(patch, name)).toEqual([patch])
})
