import type { PeerOutcome, Peers } from '@sand/devices-contract'
import { type Caller, createHandlers, helloReloadEpoch, type Hub, type HubSocket, type Request, type RequestHandler, type WireEvent } from '@sand/host-hub/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hostReload, hostReloading } from '../src/contract'
import { handleReload } from '../src/host/reload'
import { createReloadEpoch } from '../src/host/reload-epoch'

const homes: string[] = []

const tempHome = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-reload-test-'))
  homes.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of homes.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const createStubHub = () => {
  const handlers = createHandlers()
  const broadcasts: { event: WireEvent<unknown>; payload: unknown }[] = []
  const greetings = new Map<string, () => unknown>()
  const hub: Pick<Hub, 'handle' | 'answer' | 'broadcast' | 'greet'> = {
    handle: <I, O>(request: Request<I, O>, handler: RequestHandler<I, O>) => handlers.handle(request, handler),
    answer: handlers.answer,
    broadcast: (event, payload) => {
      broadcasts.push({ event, payload })
    },
    greet: (field, source) => {
      greetings.set(field.id, () => source({ device: 'browser', kind: 'browser' }, {} as HubSocket))
      return () => void greetings.delete(field.id)
    },
  }
  return { hub: hub as Hub, broadcasts, greetings }
}

test('createReloadEpoch persists counter across restarts and advances greeting epoch', async () => {
  const home = tempHome()
  const first = createReloadEpoch(home, 'boot-1')
  expect(first.current()).toBe('0:boot-1')

  const bumped = await first.bump()
  expect(bumped).toBe('1:boot-1')
  expect(first.current()).toBe('1:boot-1')

  const restarted = createReloadEpoch(home, 'boot-2')
  expect(restarted.current()).toBe('1:boot-2')
  expect(restarted.current()).not.toBe(first.current())

  const { hub, greetings } = createStubHub()
  hub.greet(helloReloadEpoch, () => restarted.current(), { fresh: true })
  expect(greetings.get(helloReloadEpoch.id)?.()).toBe('1:boot-2')
})

test('handleReload bumps epoch, broadcasts reload event, fans out to peers tolerating offline failures, and restarts locally', async () => {
  const home = tempHome()
  const epoch = createReloadEpoch(home, 'boot-home')
  const { hub, broadcasts } = createStubHub()

  const peerCalls: { request: string; input: unknown; timeout?: number }[] = []
  const fakePeers: Pick<Peers, 'callEach'> = {
    callEach: async (request, input, options) => {
      peerCalls.push({ request: request.id, input, timeout: options?.timeout })
      return [
        { pc: 'pc-online', ok: true, value: { epoch: '1:boot-peer' } },
        { pc: 'pc-offline', ok: false, error: new Error('peer offline') },
      ] as PeerOutcome<never>[]
    },
  }

  let restarted = 0
  handleReload(hub, {
    epoch,
    peers: () => fakePeers as Peers,
    restart: () => {
      restarted++
    },
    delayMs: 10,
    peerTimeoutMs: 500,
  })

  const caller: Caller = { device: 'browser-1', kind: 'browser' }
  const result = (await hub.answer(hostReload.id, { peers: true }, caller)) as {
    epoch: string
    peers?: { pc: string; ok: boolean; error?: string }[]
  }

  expect(result.epoch).toBe('1:boot-home')
  expect(result.peers).toEqual([
    { pc: 'pc-online', ok: true },
    { pc: 'pc-offline', ok: false, error: 'peer offline' },
  ])
  expect(peerCalls).toEqual([{ request: hostReload.id, input: { peers: false }, timeout: 500 }])
  expect(broadcasts).toEqual([{ event: hostReloading, payload: { epoch: '1:boot-home' } }])

  await Bun.sleep(25)
  expect(restarted).toBe(1)
})

test('handleReload skips peer fan-out when invoked by a peer PC to prevent loops', async () => {
  const home = tempHome()
  const epoch = createReloadEpoch(home, 'boot-peer')
  const { hub } = createStubHub()

  let fanOutCalls = 0
  const fakePeers: Pick<Peers, 'callEach'> = {
    callEach: async () => {
      fanOutCalls++
      return []
    },
  }

  let restarted = 0
  handleReload(hub, {
    epoch,
    peers: () => fakePeers as Peers,
    restart: () => {
      restarted++
    },
    delayMs: 10,
  })

  const peerCaller: Caller = { device: 'pc-home', kind: 'pc' }
  const result = (await hub.answer(hostReload.id, {}, peerCaller)) as { epoch: string; peers?: unknown }

  expect(result).toEqual({ epoch: '1:boot-peer' })
  expect(fanOutCalls).toBe(0)

  await Bun.sleep(25)
  expect(restarted).toBe(1)
})
