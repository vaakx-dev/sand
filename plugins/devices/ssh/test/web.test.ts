import { pcs, wire, wireHello, type Pcs, type Wire, type WireListener } from '@sand/devices-contract'
import type { Request, WireEvent } from '@sand/host-hub/contract'
import { kit, type Kit } from '@sand/ui-kit/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { sshMachines, sshStateChange, type SshState } from '../src/contract'
import sshWeb from '../src/web/index'

const fakeWire = (initial: SshState) => {
  const listeners = new Map<string, WireListener<unknown>[]>()
  const calls: string[] = []
  const service: Wire = {
    ready: () => true,
    call: <I, O>(request: Request<I, O>) => {
      calls.push(request.id)
      return Promise.resolve(initial as O)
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
  return { service, calls, emit }
}

test('devices-ssh web plugin defers ssh.state on wireHello until hosts or machines are accessed', async () => {
  const app = createApp()
  const { service, calls, emit } = fakeWire({
    hosts: [{ id: 'box', name: 'box', target: 'dev@box' }],
    machines: [],
  })
  app.provide(wire, service)
  app.provide(pcs, { online: () => true, name: (id: string) => id } as unknown as Pcs)
  app.provide(kit, {} as Kit)
  app.plugin(sshWeb)
  await app.settled()

  app.emit(wireHello)
  expect(calls).toEqual([])

  const machines = app.get(sshMachines)!
  expect(machines.hosts()).toEqual([])
  expect(calls).toEqual(['ssh.state'])
  await Promise.resolve()
  expect(machines.hosts()).toEqual([{ id: 'box', name: 'box', target: 'dev@box' }])
  expect(calls).toEqual(['ssh.state'])

  app.emit(wireHello)
  expect(calls).toEqual(['ssh.state'])

  emit(sshStateChange, { hosts: [], machines: [{ pc: 'dev', name: 'Build box', target: 'dev@box', state: 'connected' }] })
  await machines.disconnect('dev')
  expect(calls.at(-1)).toBe('ssh.disconnect')
  expect(machines.machines()).toHaveLength(1)
  emit(sshStateChange, { hosts: [], machines: [] })
  expect(machines.machines()).toEqual([])
  expect(machines.hosts()).toEqual([])
  await app.dispose()
})
