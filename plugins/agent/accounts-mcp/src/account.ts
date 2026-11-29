import type { DetectedServer, LoginAccount, LoginApp, LoginPending, LoginRemoteAccount, LoginState } from '@sand/accounts/contract'

const pendingText = (pending: LoginPending) => {
  switch (pending.kind) {
    case 'paste':
      return `waiting for the code from ${pending.url}`
    case 'device':
      return `waiting for code ${pending.code} at ${pending.url}`
    case 'browser':
      return `waiting for sign-in at ${pending.url}`
  }
}

const appText = (app: LoginApp) => {
  if (!app.installed) return `needs ${app.name} installed (${app.install})`
  return app.problem && `${app.name}: ${app.problem}`
}

const keyText = (account: LoginAccount) => {
  if (account.env) return `key from ${account.env}`
  return account.method === 'api_key' && 'API key'
}

const statusText = (account: LoginAccount) => {
  if (account.method === 'server') return `server at ${account.url}`
  return account.signedIn ? 'signed in' : 'not signed in'
}

const accountText = (account: LoginAccount, sharing: boolean) =>
  [
    `${account.id} ${account.label}: ${statusText(account)}`,
    account.email,
    account.plan && `plan ${account.plan}`,
    keyText(account),
    account.app && appText(account.app),
    account.pending && pendingText(account.pending),
    account.conflict && `${account.conflict.pc} already shares it`,
    account.error && `error: ${account.error}`,
    sharing && account.shared && 'shared',
    account.added && 'added',
    account.another && 'another',
  ]
    .filter(Boolean)
    .join(', ')

const remoteText = (account: LoginRemoteAccount) =>
  [`- ${account.id} ${account.label} on ${account.pc}`, account.email, !account.online && 'offline', account.inUse && 'in use'].filter(Boolean).join(', ')

const remoteSection = (state: LoginState) =>
  state.remote.length ? ['', 'Shared by your other PCs:', ...state.remote.map(remoteText)] : []

const usersSection = (state: LoginState) =>
  state.usedBy.length ? ['', `Your other PCs using accounts shared from here: ${state.usedBy.map(pc => pc.name).join(', ')}`] : []

const sharing = (state: LoginState) => state.pcs.length > 0

const accountList = (state: LoginState) => {
  const accounts = state.accounts.map(account => `- ${accountText(account, sharing(state))}`)
  return [...(accounts.length ? accounts : ['No accounts yet.']), ...remoteSection(state), ...usersSection(state)].join('\n')
}

const accountLine = (state: LoginState, id: string) => {
  const account = state.accounts.find(found => found.id === id)
  return account ? accountText(account, sharing(state)) : `${id} is removed.`
}

const addedLine = (before: LoginState, after: LoginState) => {
  const known = new Set(before.accounts.map(account => account.id))
  const added = after.accounts.find(account => !known.has(account.id))
  return added ? accountText(added, sharing(after)) : 'Nothing changed.'
}

const foundServerList = (servers: DetectedServer[]) =>
  servers.length
    ? servers.map(server => `- ${server.url} ${server.name}: ${server.provider}, ${server.models} models`).join('\n')
    : 'No new model servers found on this PC.'

export { accountLine, accountList, addedLine, foundServerList }
