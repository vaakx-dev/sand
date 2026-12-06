import type { InputOf } from '@sand/host-hub/contract'
import { loginPick, sourceConnect, sourceDisconnect, sourceSearch } from '@sand/logins/contract'
import type { McpToolContext } from '@sand/mcp-server/contract'
import { type LoginManageInput, required } from './fields'
import { changedText, itemsText, managerText } from './text'

type Picked = InputOf<typeof loginPick>

function pickedOf(input: LoginManageInput): Picked {
  const source = required(input.source, 'source')
  const item = required(input.item, 'item')
  const chosen = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.site !== undefined && { site: input.site }),
    ...(input.kind !== undefined && { kind: input.kind }),
  }
  if (source !== '1password') return { source, item, ...chosen }
  if (!input.vault) throw new Error('A 1Password item needs its vault')
  return { source, item, vault: input.vault, ...(input.account && { account: input.account }), ...chosen }
}

async function runManagerAction(input: LoginManageInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'manager_connect': {
      const source = required(input.source, 'source')
      const secret = required(input.secret, 'secret')
      return managerText(source, (await call(sourceConnect, { source, secret })).sources[source])
    }
    case 'manager_disconnect': {
      const source = required(input.source, 'source')
      return managerText(source, (await call(sourceDisconnect, { source })).sources[source])
    }
    case 'manager_search': {
      const source = required(input.source, 'source')
      return itemsText(await call(sourceSearch, { source, query: input.query ?? '' }))
    }
    case 'manager_pick':
      return changedText('Saved', await call(loginPick, pickedOf(input)))
    default:
      return undefined
  }
}

export { runManagerAction }
