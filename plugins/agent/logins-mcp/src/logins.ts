import type { InputOf } from '@sand/host-hub/contract'
import { loginAdd, loginChange, loginKinds, loginRemove, loginsState, loginUses } from '@sand/logins/contract'
import type { McpTool, McpToolContext } from '@sand/mcp-server/contract'
import { z } from 'zod'
import { GROUP, required, secretValue } from './fields'
import { changedText, loginsText, usesText } from './text'

type Added = InputOf<typeof loginAdd>
type VaultInput = z.output<typeof vaultInput>

const ACTIONS = ['list', 'add', 'change', 'remove', 'uses'] as const
const READ_ACTIONS = new Set<VaultInput['action']>(['list', 'uses'])
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

const vaultInput = z.object({
  action: z.enum(ACTIONS).describe('Vault operation: list, add, change, remove, or uses'),
  id: z.string().trim().min(1).optional().describe('Login id from list (for change, remove, uses)'),
  kind: z.enum(loginKinds).optional().describe('website for username/password sign-in, key for API key or token (for add)'),
  name: z.string().trim().min(1).max(100).optional().describe("Label for the login, such as 'GitHub token' or 'Northbank'"),
  site: z.string().trim().min(1).max(253).optional().describe("Website login's domain, such as bank.com"),
  username: secretValue.optional().describe('Website login username (for add, change)'),
  password: secretValue.optional().describe('Website login password (for add, change)'),
  totp: secretValue.nullable().optional().describe('Authenticator secret or otpauth:// link, or null to remove in change'),
  value: secretValue.optional().describe('Key or token value (for add, change)'),
  bots: z.array(z.string().min(1)).optional().describe('For change, bot ids allowed to use the login'),
  threads: z.array(z.string().min(1)).optional().describe('For change, thread ids allowed to use the login'),
  ask: z.boolean().optional().describe('For change, true to keep for the user only ("Ask me every time")'),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Maximum items to return for list or uses (default ${DEFAULT_LIMIT})`),
})

function addedOf(input: VaultInput): Added {
  const kind = required(input.kind, 'kind')
  const name = required(input.name, 'name')
  if (kind === 'key') {
    if (!input.value) throw new Error('A key needs its value')
    return { kind, name, value: input.value }
  }
  if (!input.site || !input.username || !input.password) throw new Error('A website login needs its site, username and password')
  return { kind, name, site: input.site, username: input.username, password: input.password, ...(input.totp && { totp: input.totp }) }
}

async function runVault(input: VaultInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return loginsText(await call(loginsState, {}), input.limit ?? DEFAULT_LIMIT)
    case 'add':
      return changedText('Saved', await call(loginAdd, addedOf(input)))
    case 'change': {
      const id = required(input.id, 'id')
      return changedText(
        'Changed',
        await call(loginChange, {
          id,
          name: input.name,
          site: input.site,
          username: input.username,
          password: input.password,
          value: input.value,
          totp: input.totp,
          bots: input.bots,
          threads: input.threads,
          ask: input.ask,
        }),
      )
    }
    case 'remove': {
      const id = required(input.id, 'id')
      await call(loginRemove, { id })
      return `Removed login ${id}.`
    }
    case 'uses': {
      const id = required(input.id, 'id')
      return usesText(id, await call(loginUses, { id }), input.limit ?? DEFAULT_LIMIT)
    }
  }
}

const loginVaultTool: McpTool<typeof vaultInput> = {
  name: 'login_vault',
  description: 'List, add, update, remove, and audit saved logins and their bot/thread sharing permissions.',
  input: vaultInput,
  secret: ['username', 'password', 'totp', 'value'],
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : action === 'remove' ? 'delete' : 'run' }),
  group: GROUP.name,
  run: runVault,
}

export { loginVaultTool }
