import { wireHello, type Wire, type WireListener } from '@sand/devices-contract'
import type { Request, WireEvent } from '@sand/host-hub/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { botSubagentWire } from '../src/contract'
import type { BridgeWeb } from '../src/web/context'
import { createRoster } from '../src/web/roster'

const fakeWire = (subagents: Record<string, string>) => {
  const listeners = new Map<string, WireListener<unknown>[]>()
  const calls: string[] = []
  const wire: Wire = {
    ready: () => true,
    call: <I, O>(request: Request<I, O>) => {
      calls.push(request.id)
      return Promise.resolve(subagents as O)
    },
    on: <P>(event: WireEvent<P>, listener: WireListener<P>) => {
      listeners.set(event.id, [...(listeners.get(event.id) ?? []), listener as WireListener<unknown>])
      return () => {}
    },
    hello: () => undefined,
    fetch: () => Promise.reject(new Error('no fetch')),
    url: path => path,
  }
  const emit = <P>(event: WireEvent<P>, payload: P) => {
    for (const listener of listeners.get(event.id) ?? []) listener(payload, 'home')
  }
  return { wire, calls, emit }
}

test('createRoster defers bot.subagents until starterOf is queried and skips eager refetch on reconnect', async () => {
  const app = createApp()
  const { wire, calls, emit } = fakeWire({ t1: 'b1' })
  const ctx = Object.assign(app, { wire }) as unknown as BridgeWeb

  const roster = createRoster(ctx)
  app.emit(wireHello)
  expect(calls).toEqual([])

  expect(roster.starterOf('t1')).toBeUndefined()
  expect(calls).toEqual(['bot.subagents'])
  await Promise.resolve()
  expect(roster.starterOf('t1')).toBe('b1')
  expect(calls).toEqual(['bot.subagents'])

  app.emit(wireHello)
  expect(calls).toEqual(['bot.subagents'])
  expect(roster.starterOf('t1')).toBe('b1')
  expect(calls).toEqual(['bot.subagents'])

  emit(botSubagentWire, ['t2', 'b2'])
  expect(roster.starterOf('t2')).toBe('b2')
})
