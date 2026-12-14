import { loginAdd, loginCancel, loginDetect, loginFinish, loginKey, loginLogout, loginRename, loginServer, loginShared, loginStart, loginStatus } from '@sand/accounts/contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { accountLine, accountList, addedLine, foundServerList } from './account'

type AuthInput = z.output<typeof authInput>
type ManageInput = z.output<typeof manageInput>
type KeyProvider = (typeof KEY_PROVIDERS)[number]

const KEY_PROVIDERS = ['anthropic', 'openai', 'openrouter'] as const
const AUTH_ACTIONS = ['sign_in', 'finish_sign_in', 'cancel_sign_in', 'sign_out', 'save_key'] as const
const MANAGE_ACTIONS = ['add', 'rename', 'share', 'save_server', 'find_servers'] as const

const GROUP: McpGroup = {
  name: 'accounts',
  label: 'Model accounts',
  summary: 'sign in and out of model accounts, add more plan accounts, save API keys and add local model servers',
}

const listInput = z.object({})

const authInput = z.object({
  action: z.enum(AUTH_ACTIONS).describe('sign_in, finish_sign_in, cancel_sign_in, sign_out, or save_key'),
  account: z.string().min(1).describe('Account id from account_list, or provider (anthropic, openai, openrouter) for save_key'),
  anyway: z.boolean().optional().describe('For sign_in, sign in though another PC already shares this account'),
  code: z.string().min(1).optional().describe('For finish_sign_in, the code copied from the sign-in page'),
  key: z.string().min(1).optional().describe('For save_key, the API key'),
  baseUrl: z.string().optional().describe('For save_key, an alternate API address'),
})

const manageInput = z.object({
  action: z.enum(MANAGE_ACTIONS).describe('add, rename, share, save_server, or find_servers'),
  account: z.string().min(1).optional().describe('Account id from account_list (for add, rename, share)'),
  name: z.string().trim().min(1).max(60).optional().describe('New name for rename, or server name for save_server'),
  id: z.string().optional().describe('For save_server, the server account id to update'),
  url: z.string().min(1).optional().describe('For save_server, its OpenAI-style API address'),
  key: z.string().min(1).optional().describe('For save_server, optional API key'),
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

async function saveServer(input: ManageInput, call: McpToolContext['call']) {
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

async function runAuth(input: AuthInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'sign_in':
      return accountLine(await call(loginStart, { account: input.account, anyway: input.anyway }), input.account)
    case 'finish_sign_in':
      return accountLine(await call(loginFinish, { account: input.account, code: required(input.code, 'code') }), input.account)
    case 'cancel_sign_in':
      return accountLine(await call(loginCancel, { account: input.account }), input.account)
    case 'sign_out':
      return accountLine(await call(loginLogout, { account: input.account }), input.account)
    case 'save_key': {
      const account = keyProvider(input.account)
      return accountLine(await call(loginKey, { account, key: required(input.key, 'key'), baseUrl: input.baseUrl }), account)
    }
  }
}

async function runManage(input: ManageInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'find_servers':
      return foundServerList(await call(loginDetect, {}))
    case 'add': {
      const account = required(input.account, 'account')
      return `Added ${await call(loginAdd, { account })}. Sign it in with account_auth(action: "sign_in").`
    }
    case 'rename': {
      const account = required(input.account, 'account')
      const name = required(input.name, 'name')
      await call(loginRename, { account, name })
      return `Renamed ${account} to ${name}.`
    }
    case 'save_server':
      return saveServer(input, call)
    case 'share': {
      const account = required(input.account, 'account')
      const shared = required(input.shared, 'shared')
      await call(loginShared, { account, shared })
      return shared ? `Your other PCs may now use ${account}.` : `Your other PCs no longer use ${account}.`
    }
  }
}

const accountListTool: McpTool<typeof listInput> = {
  name: 'account_list',
  description: 'List model accounts, API keys, local servers, and sign-in status.',
  input: listInput,
  access: 'operate',
  act: () => ({ effect: 'read' }),
  group: GROUP.name,
  run: async (_input, { call }) => accountList(await call(loginStatus, {})),
}

const accountAuthTool: McpTool<typeof authInput> = {
  name: 'account_auth',
  description: 'Sign in, finish or cancel sign-in, sign out, or save an API key for a model account.',
  input: authInput,
  parts: [
    {
      feature: 'pcs',
      fields: ['anyway'],
      description: 'Allow signing in though another PC already shares the account.',
    },
  ],
  secret: ['code', 'key'],
  access: 'operate',
  act: () => ({ effect: 'run' }),
  group: GROUP.name,
  run: runAuth,
}

const accountManageTool: McpTool<typeof manageInput> = {
  name: 'account_manage',
  description: 'Add or rename plan accounts, share accounts between PCs, and find or configure local model servers.',
  input: manageInput,
  parts: [
    {
      feature: 'pcs',
      fields: ['shared'],
      description: 'Change which accounts are shared between your PCs.',
    },
  ],
  secret: ['key'],
  access: 'operate',
  act: ({ action }) => ({ effect: action === 'find_servers' ? 'read' : 'run' }),
  group: GROUP.name,
  run: runManage,
}

const offerAccountTools = (tools: McpTools) =>
  joinDisposers(tools.group(GROUP), tools.register(accountListTool), tools.register(accountAuthTool), tools.register(accountManageTool))

export { accountAuthTool, accountListTool, accountManageTool, offerAccountTools }
