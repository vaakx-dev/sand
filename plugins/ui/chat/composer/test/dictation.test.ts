import { EditorState, type TransactionSpec } from '@codemirror/state'
import { expect, test } from 'bun:test'
import { dictation } from '../src/editor/dictation'

const field = () => {
  let thread = 'one'
  const view = {
    state: EditorState.create({ doc: 'first old last', selection: { anchor: 6, head: 9 } }),
    composing: false,
    dispatch(spec: TransactionSpec) {
      const transaction = view.state.update(spec)
      view.state = transaction.state
      if (transaction.docChanged) span.track(transaction.changes)
    },
  }
  const span = dictation(view, () => thread === 'one')
  return { view, target: span.target, open: (id: string) => (thread = id) }
}

test('dictation follows edits on both sides without replacing a later selection or crossing drafts', () => {
  const { view, target, open } = field()
  target.update('some words')
  view.dispatch({ changes: [{ from: 0, insert: 'A ' }, { from: view.state.doc.length, insert: '.' }], selection: { anchor: 2, head: 7 } })
  open('two')
  expect(target.update('late')).toBe(false)
  open('one')
  expect(target.update('the final words')).toBe(true)
  expect(view.state.doc.toString()).toBe('A first the final words last.')
  expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe('first')
  target.cancel()
  expect(view.state.doc.toString()).toBe('A first old last.')
})

test('an edit inside the live text belongs to the writer, even on cancel', () => {
  const { view, target } = field()
  target.update('some words')
  view.dispatch({ changes: { from: 6, to: 10, insert: 'my' } })
  expect(target.update('new words')).toBe(false)
  target.cancel()
  expect(view.state.doc.toString()).toBe('first my words last')
  expect(target.commit('some words and a tail')).toBe(true)
  expect(view.state.doc.toString()).toBe('first my words and a tail last')
})

test('committed dictation can be edited without disturbing the live tail', () => {
  const { view, target } = field()
  target.update('partial')
  target.commit('first sentence')
  target.update('live words')
  view.dispatch({ changes: { from: 6, to: 11, insert: 'edited' } })
  expect(target.commit('second sentence')).toBe(true)
  target.update('cancel this')
  target.cancel()
  expect(view.state.doc.toString()).toBe('first edited sentence second sentence last')
})

test('edits survive punctuation changes, a partial word and a new sentence', () => {
  const { view, target } = field()
  target.update('go to the stor')
  view.dispatch({ changes: { from: 16, to: 20, insert: 'store' } })
  target.commit('Go to the store, and buy milk.')
  expect(view.state.doc.toString()).toBe('first go to the store and buy milk. last')
})

test('uncertain alignment retains both the correction and unmatched speech', () => {
  const { view, target } = field()
  target.update('old words')
  view.dispatch({ changes: { from: 6, to: 9, insert: 'new' } })
  expect(target.commit('Something completely different.')).toBe('edited')
  expect(view.state.doc.toString()).toBe('first new words Something completely different. last')
})
