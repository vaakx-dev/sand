import type { Filled } from '@sand/computers/contract'
import type { ToolContext } from '@sand/tools/contract'
import { websiteOf } from '../service'
import { fillerOf, type ToolDeps } from './deps'

interface FillInput {
  login: string
  computer?: string
}

function filledText(filled: Filled[]) {
  return filled.length ? `Filled ${filled.join(' and ')}.` : 'Found no field to fill on this page.'
}

async function runFill(deps: ToolDeps, { login, computer }: FillInput, { conversation }: ToolContext) {
  const site = websiteOf(deps.logins.find(login))
  const fill = fillerOf(deps, computer)
  const values = await deps.logins.service.use(login, { conversation, action: 'fill', site })
  if (values.kind === 'key') throw new Error(`${login} holds a key, not a website login`)
  return filledText(await fill({ site, username: values.username, password: values.password }))
}

export { filledText, runFill }
