import { connections } from '@sand/connections/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { connectionTool } from '../src/tools'

const password = 'app-pass-agent'
const clientSecret = 'client-secret-agent'

let sand: Sand

beforeAll(async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['connections/connections'], options: { connections: { keychain: false } } })
  const service = sand.app.get(connections)
  if (!service) throw new Error('connections did not start')
  service.kind({
    id: 'pass',
    label: 'Password',
    form: {
      fields: [
        { key: 'user', label: 'User' },
        { key: 'password', label: 'App password', secret: true },
      ],
      check: async ({ user }) => `${user}@pass`,
    },
  })
  service.kind({
    id: 'web',
    label: 'Web',
    oauth: {
      authorize: 'https://auth.example.com/authorize',
      token: 'https://auth.example.com/token',
      scopes: ['calendar'],
      setup: { help: 'https://example.com/how-to', steps: 'Make a desktop client.' },
      identify: async () => 'someone',
    },
  })
})

afterAll(() => sand.stop())

const agent = () => ({ call: sand.askAs({ device: 'sand', kind: 'agent', actor: { owner: 'bot', id: 'helper' } }) })

test('an agent connects and disconnects accounts, and never gets a password or client secret back', async () => {
  const unset = await connectionTool.run({ action: 'list' }, agent())
  const saved = await connectionTool.run({ action: 'save', kind: 'pass', values: { user: 'bo', password } }, agent())
  const configured = await connectionTool.run({ action: 'set_client', kind: 'web', id: 'client-1', secret: clientSecret }, agent())
  const started = await connectionTool.run({ action: 'start', kind: 'web' }, agent())
  const listed = String(await connectionTool.run({ action: 'list' }, agent()))
  const account = listed.match(/^- (\S+) pass: bo@pass$/m)?.[1] ?? ''

  expect(unset).toContain('- web Web: OAuth, needs a client\n  Setup, from https://example.com/how-to:\n  Make a desktop client.')
  expect(account).not.toBe('')
  expect(listed).toMatch(/^- web Web: OAuth, client set$/m)
  expect(listed).toContain('\n- pass Password: form with user (User), password (App password, secret)')
  expect(started).toContain('https://auth.example.com/authorize?client_id=client-1')
  for (const answer of [saved, configured, started, listed]) {
    expect(answer).not.toContain(password)
    expect(answer).not.toContain(clientSecret)
  }

  await connectionTool.run({ action: 'remove', account }, agent())

  expect(await connectionTool.run({ action: 'list' }, agent())).toStartWith('No accounts connected.')
})
