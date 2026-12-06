import type { InputOf } from '@sand/host-hub/contract'
import { loginAdd, loginChange, loginRemove, loginsState, loginUses } from '@sand/logins/contract'
import type { McpToolContext } from '@sand/mcp-server/contract'
import { type LoginManageInput, required } from './fields'
import { changedText, loginsText, usesText } from './text'

type Added = InputOf<typeof loginAdd>

function addedOf(input: LoginManageInput): Added {
  const kind = required(input.kind, 'kind')
  const name = required(input.name, 'name')
  if (kind === 'key') {
    if (!input.value) throw new Error('A key needs its value')
    return { kind, name, value: input.value }
  }
  if (!input.site || !input.username || !input.password) throw new Error('A website login needs its site, username and password')
  return { kind, name, site: input.site, username: input.username, password: input.password, ...(input.totp && { totp: input.totp }) }
}

async function runLoginAction(input: LoginManageInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return loginsText(await call(loginsState, {}))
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
      return usesText(id, await call(loginUses, { id }))
    }
    default:
      return undefined
  }
}

export { runLoginAction }
