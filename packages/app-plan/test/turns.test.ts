import type { AppOutput } from '@sand/accounts/contract'
import { expect, test } from 'bun:test'
import { Turns } from '../src'

const recorder = () => {
  const ended: string[] = []
  const called: string[] = []
  const output: AppOutput = {
    text() {},
    thinking() {},
    call: ({ id }) => void called.push(id),
    usage() {},
    context() {},
    pause() {},
    finish: stopReason => void ended.push(`finish:${stopReason}`),
    fail: error => void ended.push(`fail:${String(error)}`),
    exit() {},
  }
  return { ended, called, turns: new Turns(output) }
}

const wire = (stops: string[]) => ({ prompt() {}, stop: () => void stops.push('stop'), close: async () => {} })

test('a stopped turn ends quietly once the app confirms, and its waiting and late tool calls are turned down', async () => {
  const { ended, called, turns } = recorder()
  const stops: string[] = []
  const session = turns.session(wire(stops))
  session.send([{ type: 'text', text: 'hello' }])
  const call = turns.result('call-1')

  const stopped = session.interrupt()
  expect(stops).toEqual(['stop'])
  await expect(call).rejects.toThrow('sand stopped this turn')
  await expect(turns.call({ id: 'late', name: 'look', input: {} })).rejects.toThrow('sand stopped this turn')
  expect(called).toEqual([])

  turns.fail(new Error('interrupted'))
  await stopped
  expect(ended).toEqual([])

  session.send([{ type: 'text', text: 'again' }])
  session.answer('call-2', { type: 'tool_result', callId: 'call-2', content: [] })
  expect(await turns.result('call-2')).toMatchObject({ callId: 'call-2' })
  turns.finish('end_turn')
  expect(ended).toEqual(['finish:end_turn'])
})

test('stopping when no turn runs settles at once without asking the app', async () => {
  const { turns } = recorder()
  const stops: string[] = []
  await turns.session(wire(stops)).interrupt()
  expect(stops).toEqual([])
})

test('a paired tool answer cannot satisfy a later call with the same id', async () => {
  const { turns } = recorder()
  const session = turns.session(wire([]))
  session.send([{ type: 'text', text: 'start' }])
  const call = { id: 'lookup', name: 'read', input: {} }
  const answer = (text: string) => ({ type: 'tool_result' as const, callId: call.id, content: [{ type: 'text' as const, text }] })
  const first = turns.call(call)
  session.answer(call.id, answer('first'))
  session.answer(call.id, answer('second'))
  const second = turns.call(call)
  const third = turns.call(call)
  session.answer(call.id, answer('third'))
  expect(await Promise.all([first, second, third])).toEqual([answer('first'), answer('second'), answer('third')])
  turns.finish()
})
