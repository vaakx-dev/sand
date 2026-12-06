import { loginAdd, loginCancel, loginDetect, loginFinish, loginKey, loginLogout, loginRename, loginServer, loginShared, loginStart, loginStatus } from '@sand/accounts/contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { accountLine, accountList, addedLine, foundServerList } from './account'

type AccountInput = z.output<typeof accountInput>
type KeyProvider = (typeof KEY_PROVIDERS)[number]

const ACTIONS = [
  'list',
  'sign_in',
  'finish_sign_in',
  'cancel_sign_in',
  'add',
  'rename',
  'save_key',
  'save_server',
  'find_servers',
  'sign_out',
  'share',
] as const

const KEY_PROVIDERS = ['anthropic', 'openai', 'openrouter'] as const

const READ_ACTIONS = new Set<AccountInput['action']>(['list', 'find_servers'])

const GROUP: McpGroup = {
  name: 'accounts',
  label: 'Model accounts',
  summary: 'sign in and out of model accounts, add more plan accounts, save API keys and add local model servers',
}

const accountInput = z.object({
  action: z.enum(ACTIONS).describe('The account operation to perform'),
  account: z.string().min(1).optional().describe('Account id from list, or provider (anthropic, openai, openrouter) for save_key'),
  anyway: z.boolean().optional().describe('For sign_in, sign in though another PC already shares this account'),
  code: z.string().min(1).optional().describe('For finish_sign_in, the code copied from the sign-in page'),
  name: z.string().trim().min(1).max(60).optional().describe('New name for rename, or server name for save_server'),
  key: z.string().min(1).optional().describe('API key for save_key or save_server'),
  baseUrl: z.string().optional().describe('For save_key, an alternate API address'),
  id: z.string().optional().describe('For save_server, the server account id to update'),
  url: z.string().min(1).optional().describe('For save_server, its OpenAI-style API address'),
  provider: z.enum(['ollama', 'lmstudio', 'server']).optional().describe('For save_server, what runs it'),
  shared: z.boolean().optional().describe('For share, whether your other PCs may use this account'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

function keyProvider(value: string): KeyProvider {
  const found = KEY_PROVIDERS.find(provider => provider === value)
  if (!found) throw new Error(`account must be one of: ${KEY_PROVIDERS.join(', ')}`)
  return found
}

async function saveServer(input: AccountInput, call: McpToolContext['call']) {
  const payload = {
    id: input.id,
    name: required(input.name, 'name'),
    url: required(input.url, 'url'),
    key: input.key,
    provider: input.provider,
  }
  if (payload.id) return accountLine(await call(loginServer, payload), payload.id)
  const before = await call(loginStatus, {})
  return addedLine(before, await call(loginServer, payload))
}

async function runAccount(input: AccountInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return accountList(await call(loginStatus, {}))
    case 'find_servers':
      return foundServerList(await call(loginDetect, {}))
    case 'sign_in': {
      const account = required(input.account, 'account')
      return accountLine(await call(loginStart, { account, anyway: input.anyway }), account)
    }
    case 'finish_sign_in': {
      const account = required(input.account, 'account')
      const code = required(input.code, 'code')
      return accountLine(await call(loginFinish, { account, code }), account)
    }
    case 'cancel_sign_in': {
      const account = required(input.account, 'account')
      return accountLine(await call(loginCancel, { account }), account)
    }
    case 'add': {
      const account = required(input.account, 'account')
      return `Added ${await call(loginAdd, { account })}. Sign it in with action "sign_in".`
    }
    case 'rename': {
      const account = required(input.account, 'account')
      const name = required(input.name, 'name')
      await call(loginRename, { account, name })
      return `Renamed ${account} to ${name}.`
    }
    case 'save_key': {
      const account = keyProvider(required(input.account, 'account'))
      const key = required(input.key, 'key')
      return accountLine(await call(loginKey, { account, key, baseUrl: input.baseUrl }), account)
    }
    case 'save_server':
      return saveServer(input, call)
    case 'sign_out': {
      const account = required(input.account, 'account')
      return accountLine(await call(loginLogout, { account }), account)
    }
    case 'share': {
      const account = required(input.account, 'account')
      const shared = required(input.shared, 'shared')
      await call(loginShared, { account, shared })
      return shared ? `Your other PCs may now use ${account}.` : `Your other PCs no longer use ${account}.`
    }
  }
}

const accountTool: McpTool<typeof accountInput> = {
  name: 'account',
  description: 'Manage model accounts, API keys, and local model servers.',
  input: accountInput,
  parts: [
    {
      feature: 'pcs',
      fields: ['anyway', 'shared'],
      description: 'Also shows and changes which accounts are shared between your PCs.',
    },
  ],
  secret: ['code', 'key'],
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runAccount,
}

const offerAccountTools = (tools: McpTools) => joinDisposers(tools.group(GROUP), tools.register(accountTool))

export { accountTool, offerAccountTools }
