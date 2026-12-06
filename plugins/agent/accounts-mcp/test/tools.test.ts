import { loginStatus } from '@sand/accounts/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { accountTool } from '../src/tools'

const key = 'sk-test-agent-saved-key'

let sand: Sand

beforeAll(async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }])
})

afterAll(() => sand.stop())

const agent = () => ({ call: sand.askAs({ device: 'sand', kind: 'agent', actor: { owner: 'thread', id: 'helper' } }) })

test('an agent saves an API key, shares it and signs out, and never gets the key back', async () => {
  const answers = [
    await accountTool.run({ action: 'save_key', account: 'openai', key: ` ${key} ` }, agent()),
    await accountTool.run({ action: 'share', account: 'openai', shared: true }, agent()),
    await accountTool.run({ action: 'list' }, agent()),
  ]

  expect(answers[2]).toContain('\n- openai OpenAI API: signed in, API key\n')
  for (const answer of answers) expect(answer).not.toContain(key)
  expect(await Bun.file(`${sand.home}/auth.json`).text()).toContain(`"${key}"`)

  const after = await accountTool.run({ action: 'sign_out', account: 'openai' }, agent())

  expect(after).toBe('openai OpenAI API: not signed in')
  expect(await Bun.file(`${sand.home}/auth.json`).text()).not.toContain(key)
})

test('a server address with a name and password in it reaches agents without them, while the page keeps them for editing', async () => {
  const added = await accountTool.run({ action: 'save_server', name: 'Box', url: 'http://someone:server-pass@127.0.0.1:9/v1' }, agent())
  const listed = await accountTool.run({ action: 'list' }, agent())

  expect(added).toStartWith('box Box: server at http://127.0.0.1:9/v1,')
  expect(listed).toContain('\n- box Box: server at http://127.0.0.1:9/v1,')
  for (const answer of [added, listed]) expect(answer).not.toContain('server-pass')
  const saved = (await sand.ask(loginStatus, {})).accounts.find(account => account.id === 'box')
  expect(saved).toMatchObject({ url: 'http://someone:server-pass@127.0.0.1:9/v1' })

  await accountTool.run({ action: 'sign_out', account: 'box' }, agent())
})
