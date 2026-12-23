import { pcHello } from '@sand/devices-contract'
import type { Threads } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { folderFacts } from '../src/contract'

test('folder facts share requests per device and directory and refresh after a reconnect burst', async () => {
  const app = createApp()
  const branches = ['main', 'release', 'feature', 'next']
  const first = Promise.withResolvers<string>()
  const facts = folderFacts(app, {} as Threads, async () => {
    const branch = branches.shift()
    return branch === 'main' ? first.promise : branch
  }, 50)
  const source = { cwd: '/repo', device: 'home' }
  const other = { ...source, device: 'remote' }
  const sibling = { ...other, cwd: '/other' }
  try {
    facts.get(source)
    facts.get(source)
    app.emit(pcHello, source.device, false)
    facts.get(other)
    facts.get(sibling)
    first.resolve('main')
    await Bun.sleep(0)
    expect([facts.get(source), facts.get(other), facts.get(sibling)]).toEqual(['main', 'release', 'feature'])
    app.emit(pcHello, source.device, false)
    app.emit(pcHello, source.device, false)
    facts.reload(source.device)
    await Bun.sleep(0)
    expect(facts.get(source)).toBe('main')
    await Bun.sleep(75)
    expect([facts.get(source), facts.get(other), facts.get(sibling)]).toEqual(['next', 'release', 'feature'])
  } finally {
    await app.dispose()
  }
})
