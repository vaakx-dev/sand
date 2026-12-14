import type { InputOf } from '@sand/host-hub/contract'
import { externalSources, loginKinds, loginPick, sourceConnect, sourceDisconnect, sourceSearch } from '@sand/logins/contract'
import type { McpTool, McpToolContext } from '@sand/mcp-server/contract'
import { z } from 'zod'
import { GROUP, required, secretValue } from './fields'
import { changedText, itemsText, managerText } from './text'

type Picked = InputOf<typeof loginPick>
type ManagerInput = z.output<typeof managerInput>

const ACTIONS = ['connect', 'disconnect', 'search', 'pick'] as const

const managerInput = z.object({
  action: z.enum(ACTIONS).describe('Password manager operation: connect, disconnect, search, or pick'),
  source: z.enum(externalSources).describe('Password manager: bitwarden, bitwarden-secrets, or 1password'),
  secret: secretValue.optional().describe('For connect, the master password or access token'),
  query: z.string().trim().max(200).optional().describe('For search, words in item name or site; empty lists everything'),
  item: z.string().trim().min(1).optional().describe('For pick, item id from search'),
  vault: z.string().trim().min(1).optional().describe('For pick on 1Password, vault id from search'),
  account: z.string().trim().min(1).optional().describe('For pick on 1Password, account from search'),
  kind: z.enum(loginKinds).optional().describe('For pick, override login kind (website or key)'),
  name: z.string().trim().min(1).max(100).optional().describe('For pick, override label for the saved login'),
  site: z.string().trim().min(1).max(253).optional().describe('For pick, override domain for the saved login'),
})

function pickedOf(input: ManagerInput): Picked {
  const item = required(input.item, 'item')
  const chosen = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.site !== undefined && { site: input.site }),
    ...(input.kind !== undefined && { kind: input.kind }),
  }
  if (input.source !== '1password') return { source: input.source, item, ...chosen }
  if (!input.vault) throw new Error('A 1Password item needs its vault')
  return { source: input.source, item, vault: input.vault, ...(input.account && { account: input.account }), ...chosen }
}

async function runManager(input: ManagerInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'connect': {
      const secret = required(input.secret, 'secret')
      return managerText(input.source, (await call(sourceConnect, { source: input.source, secret })).sources[input.source])
    }
    case 'disconnect':
      return managerText(input.source, (await call(sourceDisconnect, { source: input.source })).sources[input.source])
    case 'search':
      return itemsText(await call(sourceSearch, { source: input.source, query: input.query ?? '' }))
    case 'pick':
      return changedText('Saved', await call(loginPick, pickedOf(input)))
  }
}

const loginManagerTool: McpTool<typeof managerInput> = {
  name: 'login_manager',
  description: 'Connect or disconnect external password managers (Bitwarden, 1Password), search their items, and import them.',
  input: managerInput,
  secret: ['secret'],
  access: 'operate',
  act: ({ action }) => ({ effect: action === 'search' ? 'read' : 'run' }),
  group: GROUP.name,
  run: runManager,
}

export { loginManagerTool }
