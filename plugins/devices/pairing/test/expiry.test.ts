import type { PairSettled, Registry } from '@sand/devices-contract'
import { pairSettled } from '@sand/devices-contract'
import type { Hub } from '@sand/host-hub/contract'
import { expect, jest, test } from 'bun:test'
import { createDecisions } from '../src/joins/decisions'
import { createIncoming } from '../src/joins/incoming'

test('the earliest local or relayed join expires first and idle pairing has no timer', () => {
  jest.useFakeTimers()
  const settled: PairSettled[] = []
  const hub = {
    broadcast(event: unknown, value: PairSettled) {
      if (event === pairSettled) settled.push(value)
    },
  } as unknown as Hub
  const pc = { id: 'local', name: 'Desktop' }
  const incoming = createIncoming(() => pc)
  const decisions = createDecisions({ hub, registry: {} as Registry, thisPc: pc, incoming, peers: () => undefined })
  try {
    expect(jest.getTimerCount()).toBe(0)
    const request = incoming.open({ kind: 'pc', publicKey: 'example', name: 'Notebook', platform: 'linux' }, 'localhost')
    decisions.announceRequest(request)
    const remote = { ...request, id: 'relay', pc: 'other', expires: Date.now() + 1000 }
    decisions.receive({ requests: [remote], settled: [] }, remote.pc)
    expect(jest.getTimerCount()).toBe(1)
    jest.advanceTimersByTime(1000)
    expect(settled.map(item => item.id)).toEqual([remote.id])
    expect(decisions.pending()).toEqual([request])
    jest.advanceTimersByTime(request.expires - Date.now())
    expect(settled.map(item => item.id)).toEqual([remote.id, request.id])
    expect(incoming.get(request.id)?.settled?.outcome).toBe('expired')
    jest.runAllTimers()
    expect(incoming.get(request.id)).toBeUndefined()
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    decisions.stop()
    jest.useRealTimers()
  }
})
