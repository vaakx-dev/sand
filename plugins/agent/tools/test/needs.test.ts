import type { Conversation, ConversationRole } from '@sand/engine/contract'
import { expect, test } from 'bun:test'
import { z } from 'zod'
import { createCatalog } from '../src/catalog/catalog'
import type { Choices } from '../src/catalog/choices'
import { type Need, needs } from '../src/contract'

const conversationOf = (role: ConversationRole): Conversation => ({
  id: role,
  role,
  cwd: '.',
  append() {
    throw new Error('the catalog does not write')
  },
  path: () => [],
  entries: () => [],
})

const choices: Choices = { get: () => undefined, set: async () => {} }

const call = (name: string) => ({ type: 'tool_call' as const, id: name, name, input: {} })

const startCatalog = () => {
  const catalog = createCatalog(choices, () => {})
  const tool = (name: string, needed: Need[]) => catalog.register({ name, description: name, needs: needed, input: z.object({}), run: () => name })
  tool('plain', [])
  tool('shell', ['pc'])
  tool('worktree', ['thread', 'pc'])
  return catalog
}

const names = (catalog: ReturnType<typeof startCatalog>, role: ConversationRole) => catalog.specs([], conversationOf(role)).map(spec => spec.name)

test('a conversation gets only the tools whose needs are offered for it', async () => {
  const catalog = startCatalog()
  catalog.offer(chat => (chat.role === 'thread' ? needs : []))
  const offered: Need[] = []
  catalog.offer(chat => (chat.role === 'bot' ? offered : []))

  expect(names(catalog, 'thread')).toEqual(['plain', 'shell', 'worktree'])
  expect(names(catalog, 'bot')).toEqual(['plain'])
  offered.push('pc')
  expect(names(catalog, 'bot')).toEqual(['plain', 'shell'])
})

test('a tool whose needs nobody offers cannot be run by name', async () => {
  const catalog = startCatalog()
  const context = { cwd: '.', signal: new AbortController().signal, conversation: conversationOf('bot'), turn: 't', progress() {}, wait: () => () => {}, messaged: new AbortController().signal }

  expect(await catalog.run(call('shell'), context)).toMatchObject({ isError: true, content: [{ text: 'Unknown tool: shell' }] })
  expect(await catalog.run(call('plain'), context)).toMatchObject({ content: [{ text: 'plain' }] })
})
