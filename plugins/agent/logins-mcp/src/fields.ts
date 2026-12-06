import { externalSources, loginKinds } from '@sand/logins/contract'
import type { McpGroup } from '@sand/mcp-server/contract'
import { z } from 'zod'

type LoginManageInput = z.output<typeof loginManageInput>

const ACTIONS = [
  'list',
  'add',
  'change',
  'remove',
  'uses',
  'waiting',
  'answer_secret',
  'answer_code',
  'decline',
  'manager_connect',
  'manager_disconnect',
  'manager_search',
  'manager_pick',
] as const

const READ_ACTIONS = new Set<LoginManageInput['action']>(['list', 'uses', 'waiting', 'manager_search'])

const GROUP: McpGroup = {
  name: 'login-manage',
  label: 'Manage logins',
  summary: 'add, change and remove saved logins, choose which bots and threads may use each, connect password managers and answer secret and code requests',
}

const secretValue = z.string().min(1).max(4000)

const loginManageInput = z.object({
  action: z.enum(ACTIONS).describe('The login management operation to perform'),
  id: z.string().trim().min(1).optional().describe('Login id from list, or request id from waiting'),
  kind: z.enum(loginKinds).optional().describe('website for username/password sign-in, key for API key or token'),
  name: z.string().trim().min(1).max(100).optional().describe("Label for the login, such as 'GitHub token' or 'Northbank'"),
  site: z.string().trim().min(1).max(253).optional().describe("Website login's domain, such as bank.com"),
  username: secretValue.optional().describe('Website login username (for add, change, answer_secret)'),
  password: secretValue.optional().describe('Website login password (for add, change, answer_secret)'),
  totp: secretValue.nullable().optional().describe('Authenticator secret or otpauth:// link, or null to remove in change'),
  value: secretValue.optional().describe('Key or token value (for add, change, answer_secret)'),
  bots: z.array(z.string().min(1)).optional().describe('For change, bot ids allowed to use the login'),
  threads: z.array(z.string().min(1)).optional().describe('For change, thread ids allowed to use the login'),
  ask: z.boolean().optional().describe('For change, true to keep for the user only ("Ask me every time")'),
  session: z.string().trim().min(1).optional().describe('Thread or bot id (for waiting, answer_secret, answer_code, decline)'),
  save: z.boolean().optional().describe('For answer_secret, true to save as a login or false for one-time use'),
  code: z.string().trim().min(1).max(64).optional().describe('For answer_code, the verification code'),
  approved: z.literal(true).optional().describe('For answer_code, true when approved on another device'),
  source: z.enum(externalSources).optional().describe('Password manager: bitwarden, bitwarden-secrets, or 1password'),
  secret: secretValue.optional().describe('For manager_connect, the master password or access token'),
  query: z.string().trim().max(200).optional().describe('For manager_search, words in item name or site; empty lists everything'),
  item: z.string().trim().min(1).optional().describe('For manager_pick, item id from manager_search'),
  vault: z.string().trim().min(1).optional().describe('For manager_pick on 1Password, vault id from manager_search'),
  account: z.string().trim().min(1).optional().describe('For manager_pick on 1Password, account from manager_search'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

export { ACTIONS, GROUP, loginManageInput, READ_ACTIONS, required, type LoginManageInput }
