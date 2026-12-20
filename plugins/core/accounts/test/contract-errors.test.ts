import { expect, test } from 'bun:test'
import { evict } from 'drydock'
import { resolve } from 'node:path'
import * as original from '../src/contract'
import { ResumableExit } from '../src/apps/signals'

test('provider errors keep distinct identities across contract reloads', async () => {
  evict(resolve(import.meta.dir, '../src/contract'))
  const fresh = await import('../src/contract')
  const kinds = ['ThreadLost', 'AccountGone', 'UsageLimited', 'RequestRejected', 'ProviderTrouble', 'StreamStalled'] as const
  for (const kind of kinds) {
    expect(fresh[kind]).not.toBe(original[kind])
    const error = new fresh[kind]('unavailable')
    expect(error).toBeInstanceOf(original[kind])
    expect(new original[kind]('unavailable')).toBeInstanceOf(fresh[kind])
    expect(Object.assign(new Error(), { name: kind })).not.toBeInstanceOf(original[kind])
    for (const other of kinds) if (other !== kind) expect(error).not.toBeInstanceOf(original[other])
  }
  expect(new ResumableExit()).toBeInstanceOf(fresh.ThreadLost)
  expect(new original.ThreadLost()).not.toBeInstanceOf(ResumableExit)
})
