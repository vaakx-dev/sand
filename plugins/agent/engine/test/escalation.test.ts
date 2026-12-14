import { startSand, type Sand } from '@sand/harness'
import type { Reply } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { turns, turnEnd, type AgentContext, type TurnInfo } from '../src/contract'

let sand: Sand | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
})

const waitCall: Reply = [{ type: 'call', name: 'ask', input: {} }]
const done: Reply = [{ type: 'text', text: 'Done.' }]

async function startWithWaitTool(replies: Reply[]) {
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }])
  const closed: TurnInfo[] = []
  sand.app.on(turnEnd, (_conversation, _result, turn) => {
    closed.push(turn)
  })
  sand.tool('ask', (_input, context) => {
    const stop = context.wait({ kind: 'permission', call: 'call-1', title: 'Approve action' })
    stop()
    return 'approved'
  })
  const children = new Map<string, AgentContext>()
  sand.app.get(turns)!.resolveAgent(conversation => children.get(conversation.id))
  const childChat = (parent: string) => {
    const chat = sand!.chat('fake/m')
    children.set(chat.id, { role: 'sub', parent })
    return chat
  }
  return { sand, closed, childChat }
}

test('child turns (sub) never auto-notify or wake their parent on wait or turnEnd', async () => {
  const { sand, closed, childChat } = await startWithWaitTool([waitCall, done, waitCall, done])
  const parent = sand.chat('fake/m')
  const sub = childChat(parent.id)

  await sand.turns.run(sub, 'Background task', { origin: 'agent' })
  await sand.turns.run(sub, 'Direct user task', { origin: 'user' })

  expect(closed.map(turn => ({ role: turn.role, parent: turn.parent }))).toEqual([
    { role: 'sub', parent: parent.id },
    { role: 'sub', parent: parent.id },
  ])
  expect(parent.path().filter(entry => entry.type === 'message')).toEqual([])
  expect(sand.turns.list(parent)).toEqual([])
})
