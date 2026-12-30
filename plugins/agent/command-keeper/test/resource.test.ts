import { expect, test } from 'bun:test'
import { Keeper } from '../src/keeper'

const spec = { id: 'job_flash', conversation: 'project', label: 'Flash board', command: 'flash', resource: 'board', cwd: process.cwd() }
const claim = { resource: spec.resource, owner: 'probe', signal: new AbortController().signal }

test('a failed spawn leaves no job or resource holder', async () => {
  const keeper = new Keeper({ started() {}, output() {}, exit() {} })
  expect(() => keeper.start({ ...spec, argv: ['sand-does-not-exist-executable'], verbatim: false })).toThrow()
  expect(keeper.kept()).toEqual([])
  expect(await keeper.foreground(claim, async () => 'connected')).toBe('connected')
})

test('an adopted process holds its resource from its original start until exit', async () => {
  const keeper = new Keeper({ started() {}, output() {}, exit() {} })
  const adopted = keeper.adopt({ ...spec, pid: 123, output: { text: '', start: 0 }, started: Date.now() - 120_000 }, async () => {})
  const probe = () => keeper.foreground(claim, async () => 'connected')
  await expect(probe()).rejects.toThrow(/board.*busy.*job_flash.*Flash board.*2m/)
  adopted.exit(1)
  expect(await probe()).toBe('connected')
})
