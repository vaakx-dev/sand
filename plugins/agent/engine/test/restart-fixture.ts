import type { Sand } from '@sand/harness'
import { ledger } from '@sand/ledger/contract'
import { createTurnStore } from '../src/store/turns'

export function interruptedChats(sand: Sand, rows: number, width: number) {
  const storage = sand.app.get(ledger)!
  const turns = createTurnStore(storage.db)
  const payload = { deadBranch: 'x'.repeat(width) }
  return Array.from({ length: 20 }, (_, index) => {
    const session = sand.chat('fake/m')
    const turn = `interrupted-${index}`
    storage.tx(() => {
      for (let i = 0; i < rows; i++) session.append('history', { note: i })
      const fork = session.head
      for (let i = 0; i < rows; i++) session.append('history', payload)
      session.checkout(fork)
      const prompt = session.append('message', { role: 'user', content: [{ type: 'text', text: 'go' }] }, { turn })
      session.append('message', { role: 'assistant', content: [{ type: 'tool_call', name: 'echo', id: turn, input: {} }] }, { turn })
      session.append('message', { role: 'user', content: [{ type: 'tool_result', callId: turn, content: [{ type: 'text', text: turn }] }] }, { turn })
      turns.open({ id: turn, session: session.id, prompt: prompt.id, started: Date.now(), holder: 'former', lease: Date.now() + 60_000, origin: 'user', selection: { model: 'fake/m', source: 'fake', speed: 'normal' } })
    })
    return { session: session.id, turn }
  })
}
