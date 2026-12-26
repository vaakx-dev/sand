import { expect, mock, test } from 'bun:test'
import { sand } from '@sand/ui-theme/contract'
import { drawDiagram } from '../src/web/integrations/mermaid'

test('drawing consecutive diagrams needs no attached measurement nodes', async () => {
  const body = {}
  let initializations = 0
  const library = {
    initialize() { initializations++ },
    render: async (_id: string, source: string) => ({ svg: '<svg><text>' + source + '</text></svg>' }),
  }
  mock.module('mermaid', () => ({ default: library }))
  Object.assign(globalThis, { document: { body }, getComputedStyle: () => ({ fontFamily: 'sans-serif' }) })
  try {
    for (const source of ['A', 'B']) {
      expect(await drawDiagram(sand, source)).toEqual({ kind: 'drawn', svg: '<svg><text>' + source + '</text></svg>' })
    }
    expect(initializations).toBe(1)
  } finally {
    mock.restore()
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'getComputedStyle')
  }
})
