import type { Account, ConnectionState, Field, KindInfo } from '@sand/connections/contract'

const accountText = (account: Account) =>
  [`- ${account.id} ${account.kind}: ${account.name}`, account.readOnly && 'read only', account.problem && `problem: ${account.problem}`].filter(Boolean).join(', ')

const fieldText = (field: Field) => (field.secret ? `${field.key} (${field.label}, secret)` : `${field.key} (${field.label})`)

const indented = (text: string) => text.split('\n').map(line => `  ${line}`)

const oauthText = (kind: KindInfo) => {
  const facts = [`- ${kind.id} ${kind.label}: OAuth`, kind.client ? 'client set' : 'needs a client', kind.readOnly && 'can be read only'].filter(Boolean).join(', ')
  if (kind.client || !kind.setup) return [facts]
  return [facts, `  Setup, from ${kind.setup.help}:`, ...indented(kind.setup.steps)]
}

const formText = (kind: KindInfo) => {
  const line = `- ${kind.id} ${kind.label}: form with ${(kind.fields ?? []).map(fieldText).join(', ')}`
  return kind.help ? [line, ...indented(kind.help)] : [line]
}

const kindText = (kind: KindInfo) => (kind.method === 'oauth' ? oauthText(kind) : formText(kind))

const connectionList = ({ accounts, kinds }: ConnectionState) =>
  [
    ...(accounts.length ? ['Accounts:', ...accounts.map(accountText)] : ['No accounts connected.']),
    '',
    ...(kinds.length ? ['Kinds you can connect:', ...kinds.flatMap(kindText)] : ['No kinds to connect.']),
  ].join('\n')

export { connectionList }
