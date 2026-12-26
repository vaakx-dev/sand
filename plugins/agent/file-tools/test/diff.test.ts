import { expect, test } from 'bun:test'
import type { ToolView, ToolViews } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { editRenderer } from '../src/web/diff'

test('an edit shares one diff between counts and expansion, including result line numbers', () => {
  let reads = 0
  const input = {
    path: 'report.txt',
    old_string: 'first\nold\nlast',
    get new_string() {
      reads++
      return ['first', ...Array.from({ length: 2000 }, (_, i) => 'line ' + i), 'last'].join('\n')
    },
  }
  const tool: ToolView = { thread: 't', status: 'running', call: { type: 'tool_call', id: 'c', name: 'edit', input } }
  let limit = 12
  const fold: Kit['fold'] = ({ render }) => {
    const content = render!(limit)
    if (!isValidElement(content)) throw new Error('Expected a diff grid')
    return content
  }
  const view = editRenderer({ fold } as Kit, {
    field: (input: Record<string, string>, key: string) => input[key],
    resultText: () => 'Updated report at line 42',
  } as ToolViews)
  const body = () => renderToStaticMarkup(view.body!(tool) as React.ReactNode)
  expect(view.label!(tool)).toBe('report.txt')
  expect(view.meta!(tool)).toBe('+2000 −1')
  expect(body().match(/<span/g)).toHaveLength(24)
  limit = Infinity
  expect(body()).toContain('line 1999')
  expect(reads).toBe(1)
  tool.result = { type: 'tool_result', callId: 'c', content: [] }
  expect(body()).toContain('>42</span>')
  expect(reads).toBe(2)
})
