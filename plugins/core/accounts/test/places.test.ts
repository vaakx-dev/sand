import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { afterEach, expect, test } from 'bun:test'
import { loginAdd, loginLogout, loginRename } from '../src/contract'

let sand: Sand

afterEach(() => sand.stop())

test('a plan that runs over its own API keeps a name the user gives it', async () => {
  sand = await startSand([{ id: 'keyed', label: 'Keyed Plan', api: 'anthropic', models: ['m'], replies: [] }])
  const renamed = (await sand.ask(loginRename, { account: 'keyed', name: 'Main' })).accounts.map(({ id, label }) => ({ id, label }))
  expect(renamed).toContainEqual({ id: 'keyed', label: 'Main' })
})

test('an added account joins its plan under its own name without a model of its own, and leaves it once removed', async () => {
  sand = await startSand([{ id: 'fake', label: 'Fake Plan', models: ['m'], replies: [] }])
  const added = await sand.ask(loginAdd, { account: 'fake' })
  const members = () => (sand.llm.members?.('fake/m') ?? []).map(model => model.source)
  await until(() => members().includes(added), { timeoutMs: 10_000 })
  const listed = (await sand.ask(loginRename, { account: added, name: 'Spare' })).accounts.map(({ id, label, signedIn }) => ({ id, label, signedIn }))
  expect(listed).toContainEqual({ id: 'fake', label: 'Fake Plan', signedIn: true })
  expect(listed).toContainEqual({ id: added, label: 'Spare', signedIn: true })
  expect(sand.llm.models?.().map(model => model.id)).toEqual(['fake/m'])
  expect(sand.llm.find?.(`${added}/m`)?.id).toBe('fake/m')

  const renamed = (await sand.ask(loginRename, { account: 'fake', name: 'Main' })).accounts.map(({ id, label }) => ({ id, label }))
  expect(renamed).toContainEqual({ id: 'fake', label: 'Main' })
  expect(sand.llm.sources?.().map(source => source.label)).toEqual(['Fake Plan'])

  await sand.ask(loginLogout, { account: added })
  await until(() => !members().includes(added), { timeoutMs: 10_000 })
  expect(members()).toEqual(['fake'])
})
