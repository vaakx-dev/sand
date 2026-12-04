import type { ConversationRef } from '@sand/engine/contract'
import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { service } from 'drydock'

export const loginKinds = ['website', 'key'] as const

export type LoginKind = (typeof loginKinds)[number]

export const externalSources = ['bitwarden', 'bitwarden-secrets', '1password'] as const

export type External = (typeof externalSources)[number]

export type Source = 'sand' | External

export type Pointer =
  | { source: 'bitwarden'; item: string }
  | { source: 'bitwarden-secrets'; item: string }
  | { source: '1password'; item: string; vault: string; account?: string }

export type Login = {
  id: string
  kind: LoginKind
  name: string
  site?: string
  bots: string[]
  threads: string[]
  ask: boolean
  totp: boolean
  added: number
} & ({ source: 'sand' } | Pointer)

export type SignIn = { status: 'signed-out' | 'locked' | 'ready'; account?: string }

export type SourceStatus = { status: 'missing' } | ({ saved: boolean } & (SignIn | { status: 'failed'; message: string }))

export type SourceItem = Pointer & {
  name: string
  kind: LoginKind
  sites: string[]
  totp?: boolean
  place?: string
}

export type LoginValues = { kind: 'website'; username: string; password: string } | { kind: 'key'; value: string }

export const useActions = ['fill', 'code', 'env', 'input'] as const

export type UseAction = (typeof useActions)[number]

export type Grant = 'bot' | 'thread' | 'user'

export interface Use {
  login: string
  at: number
  action: UseAction
  owner: ConversationRef['owner']
  conversation: string
  title: string
  bot?: string
  site?: string
  grant: Grant
}

export type Access = 'allowed' | 'ask' | 'unshared'

export interface UseRequest {
  conversation: ConversationRef
  action: UseAction
  site?: string
}

export interface Logins {
  use(login: string, request: UseRequest): Promise<LoginValues>
  redact(text: string): string
}

export const logins = service<Logins>('logins')

const USERNAME_SUFFIX = '/username'

const refOf = (ref: string) =>
  ref.endsWith(USERNAME_SUFFIX) ? { id: ref.slice(0, -USERNAME_SUFFIX.length), username: true } : { id: ref, username: false }

const valueOf = (values: LoginValues, id: string, username: boolean) => {
  if (values.kind === 'website') return username ? values.username : values.password
  if (username) throw new Error(`The login ${id} is a key and has no username`)
  return values.value
}

export const loginValues = async (service: Logins, refs: readonly string[], request: UseRequest) => {
  const used = new Map<string, Promise<LoginValues>>()
  const use = (id: string) => {
    const values = used.get(id) ?? service.use(id, request)
    used.set(id, values)
    return values
  }
  const value = async (ref: string) => {
    const { id, username } = refOf(ref)
    return [ref, valueOf(await use(id), id, username)] as const
  }
  return new Map(await Promise.all([...new Set(refs)].map(value)))
}

export type Listed = Login & { access?: Access }

export interface LoginsState {
  logins: Listed[]
  keychain: boolean
  sources: Record<External, SourceStatus>
}

export const loginsWire = wireEvent<LoginsState>('logins.state')

export const loginsToolGroup = 'logins'

const id = schema(z => z.string().min(1))
const name = schema(z => z.string().trim().min(1).max(100))
const site = schema(z => z.string().trim().min(1).max(253))
const secret = schema(z => z.string().min(1).max(4000))

export const loginsState = request('logins.state', { input: z => z.object({}), output: type<LoginsState>(), callers: 'any' })

export const loginAdd = request('logins.add', {
  input: z => z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('website'), name: name(z), site: site(z), username: secret(z), password: secret(z), totp: secret(z).optional() }),
    z.object({ kind: z.literal('key'), name: name(z), value: secret(z) }),
  ]),
  output: type<Login>(),
  callers: 'any',
})

export const loginChange = request('logins.change', {
  input: z => z.object({
    id: id(z),
    name: name(z).optional(),
    site: site(z).optional(),
    username: secret(z).optional(),
    password: secret(z).optional(),
    value: secret(z).optional(),
    totp: secret(z).nullable().optional(),
    bots: z.array(id(z)).optional(),
    threads: z.array(id(z)).optional(),
    ask: z.boolean().optional(),
  }),
  output: type<Login>(),
  callers: 'any',
})

const external = schema(z => z.enum(externalSources))
const ref = schema(z => z.string().regex(/^[A-Za-z0-9][\w.@-]{0,199}$/, 'Not an item id'))
const picked = schema(z => ({ name: name(z).optional(), site: site(z).optional(), kind: z.enum(loginKinds).optional() }))

export const sourceConnect = request('logins.connect', { input: z => z.object({ source: external(z), secret: secret(z) }), output: type<LoginsState>(), callers: 'any' })

export const sourceDisconnect = request('logins.disconnect', { input: z => z.object({ source: external(z) }), output: type<LoginsState>(), callers: 'any' })

export const sourceSearch = request('logins.search', {
  input: z => z.object({ source: external(z), query: z.string().trim().max(200) }),
  output: type<SourceItem[]>(),
  callers: 'any',
})

export const loginPick = request('logins.pick', {
  input: z => z.discriminatedUnion('source', [
    z.object({ source: z.literal('bitwarden'), item: ref(z), ...picked(z) }),
    z.object({ source: z.literal('bitwarden-secrets'), item: ref(z), ...picked(z) }),
    z.object({ source: z.literal('1password'), item: ref(z), vault: ref(z), account: ref(z).optional(), ...picked(z) }),
  ]),
  output: type<Login>(),
  callers: 'any',
})

export const loginRemove = request('logins.remove', { input: z => z.object({ id: id(z) }), output: type<LoginsState>(), callers: 'any' })

export const loginUses = request('logins.uses', { input: z => z.object({ id: id(z) }), output: type<Use[]>(), callers: 'any' })

export type AskStatus = 'saved' | 'held' | 'filled' | 'approved' | 'declined' | 'timed_out' | 'cancelled'

export interface SecretRequest {
  id: string
  title: string
  reason: string
  placeholder?: string
  site?: string
  once?: boolean
}

export interface CodeRequest {
  id: string
  login: string
  name: string
  site: string
  prompt: string
}

export interface AskAnswer {
  id: string
  status: AskStatus
  login?: string
}

export const secretEntry = 'secret-request'
export const codeEntry = 'login-code'
export const answerEntry = 'secret-answer'

export type Waiting = { session: string } & (({ kind: 'secret' } & SecretRequest) | ({ kind: 'code' } & CodeRequest))

const target = schema(z => ({ session: id(z), id: id(z) }))

export const askWaiting = request('logins.waiting', {
  input: z => z.object({ session: id(z).optional() }),
  output: type<Waiting[]>(),
  place: 'thread',
  callers: 'any',
})
export const askDecline = request('logins.decline', { input: z => z.object(target(z)), output: type<void>(), place: 'thread', callers: 'any' })
export const secretSave = request('logins.secret', {
  input: z => z.union([z.object({ ...target(z), save: z.boolean(), value: secret(z) }), z.object({ ...target(z), save: z.boolean(), username: secret(z), password: secret(z) })]),
  output: type<void>(),
  place: 'thread',
  callers: 'any',
})
export const codeAnswer = request('logins.code', {
  input: z => z.union([z.object({ ...target(z), code: z.string().trim().min(1).max(64) }), z.object({ ...target(z), approved: z.literal(true) })]),
  output: type<void>(),
  place: 'thread',
  callers: 'any',
})
