import type { External, Grant, Listed, Login, LoginsState, SourceItem, SourceStatus, Use, Waiting } from '@sand/logins/contract'

const GRANTS: Record<Grant, string> = { bot: 'shared with the bot', thread: 'shared with the thread', user: 'the user allowed it' }

const STATUS_TEXT: Record<SourceStatus['status'], string> = {
  missing: 'not installed',
  'signed-out': 'signed out',
  locked: 'locked',
  ready: 'ready',
  failed: 'failed',
}

const listOf = (ids: string[]) => (ids.length ? ids.join(', ') : 'none')

const facts = (login: Login) =>
  [login.kind, login.site, login.source === 'sand' ? '' : `from ${login.source}`, login.totp ? 'authenticator' : ''].filter(Boolean).join(', ')

const summary = (login: Login) => `${login.id}: ${login.name} (${facts(login)})`

const sharing = ({ ask, threads, bots }: Login) => (ask ? 'kept for the user only, asks every time' : `shared with threads: ${listOf(threads)}; bots: ${listOf(bots)}`)

const listedLine = (login: Listed) => `- ${summary(login)} — ${login.access ? `your access: ${login.access}; ` : ''}${sharing(login)}`

const statusText = (status: SourceStatus) => {
  if (status.status === 'failed') return `failed: ${status.message}`
  if ('account' in status && status.account) return `${STATUS_TEXT[status.status]} as ${status.account}`
  return STATUS_TEXT[status.status]
}

const managersText = (sources: LoginsState['sources']) =>
  `Password managers: ${Object.entries(sources)
    .map(([source, status]) => `${source} ${statusText(status)}`)
    .join('; ')}.`

const loginsText = ({ logins, sources }: LoginsState) => {
  const listed = logins.length ? logins.map(listedLine).join('\n') : 'No saved logins.'
  return `${listed}\n${managersText(sources)}`
}

const changedText = (verb: string, login: Login) => `${verb} login ${summary(login)}, ${sharing(login)}.`

const managerText = (source: External, status: SourceStatus) => `${source} is ${statusText(status)}.`

const itemLine = ({ item, name, kind, sites, totp, place, ...pointer }: SourceItem) => {
  const where = 'vault' in pointer ? ` vault ${pointer.vault}${pointer.account ? ` account ${pointer.account}` : ''}` : ''
  const details = [kind, ...sites, totp ? 'authenticator' : '', place].filter(Boolean).join(', ')
  return `- ${item}${where}: ${name} (${details})`
}

const itemsText = (items: SourceItem[]) => (items.length ? items.map(itemLine).join('\n') : 'No items match.')

const minute = (at: number) => `${new Date(at).toISOString().slice(0, 16)}Z`

const useLine = ({ at, action, owner, conversation, title, site, grant }: Use) =>
  `- ${minute(at)} ${action}${site ? ` on ${site}` : ''} by ${owner} ${conversation} "${title}", ${GRANTS[grant]}`

const usesText = (id: string, uses: Use[]) => (uses.length ? uses.map(useLine).join('\n') : `Login ${id} has not been used.`)

const waitingLine = (waiting: Waiting) => {
  const asked = waiting.kind === 'secret' ? `secret "${waiting.title}"${waiting.site ? ` for ${waiting.site}` : ''}: ${waiting.reason}` : `code for ${waiting.name} (${waiting.site}): ${waiting.prompt}`
  return `- ${waiting.id} in ${waiting.session}: ${asked}`
}

const waitingText = (waiting: Waiting[]) => (waiting.length ? waiting.map(waitingLine).join('\n') : 'No requests waiting.')

export { changedText, itemsText, loginsText, managerText, usesText, waitingText }
