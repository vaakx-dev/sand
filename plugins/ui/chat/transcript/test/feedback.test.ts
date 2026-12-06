import { expect, test } from 'bun:test'
import { type Entry, feedbackOnly, internalNoteBlock, type Message, noteBlock } from '@sand/chats/contract'
import { settledItems } from '../src/items/settled'

const messageEntry = (id: string, parent: string | null, seq: number, data: Message): Entry => ({
  id,
  session: 's1',
  parent,
  seq,
  at: seq * 100,
  turn: 'turn-1',
  type: 'message',
  data,
})

test('internal and legacy empty-reply nudges are hidden in settledItems while normal notes remain visible', () => {
  const internalMsg: Message = { role: 'user', content: [internalNoteBlock('sand', 'Your last reply was empty. Continue the task or give your answer.')] }
  const legacyMsg: Message = {
    role: 'user',
    content: [noteBlock('sand', 'Your last reply was empty. Continue the task or give your answer. If you meant to say nothing, end your turn again without writing anything.')],
  }
  const visibleMsg: Message = { role: 'user', content: [noteBlock('sand', 'Worktree moved to a new branch.')] }

  expect(feedbackOnly(internalMsg)).toBe(true)
  expect(feedbackOnly(legacyMsg)).toBe(true)

  const path: Entry[] = [
    messageEntry('u1', null, 1, { role: 'user', content: [{ type: 'text', text: 'Check this' }] }),
    messageEntry('a1', 'u1', 2, { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }] }),
    messageEntry('n1', 'a1', 3, internalMsg),
    messageEntry('a2', 'n1', 4, { role: 'assistant', content: [{ type: 'thinking', thinking: 'still hmm' }] }),
    messageEntry('n2', 'a2', 5, legacyMsg),
    messageEntry('n3', 'n2', 6, visibleMsg),
    messageEntry('a3', 'n3', 7, { role: 'assistant', content: [{ type: 'text', text: 'All set.' }] }),
  ]

  const { items } = settledItems({ id: 's1' }, path, () => false, () => undefined)
  const notices = items.filter(item => item.kind === 'notice')
  expect(notices.map(item => item.text)).toEqual(['Worktree moved to a new branch.'])
  expect(items.map(item => item.kind)).toEqual(['user', 'thinking', 'thinking', 'notice', 'text'])
})
