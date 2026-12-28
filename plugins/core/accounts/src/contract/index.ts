import type { Session } from '@sand/chats/contract'
import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { event, service } from 'drydock'
import type { LLM, LLMEvent, Limits } from './llm'
import type { DetectedServer, KeyKind, LoginState } from './login'
import type { ModelInfo } from './models'
import type { Plans } from './plans'

export type * from './live'
export type * from './llm'
export type * from './login'
export * from './match'
export type * from './models'
export { efforts, isEffort } from './models'
export { wireArguments, wireText } from './payload'
export type * from './plans'
export { heldKey, unavailable, windowsBySource } from './pool'
export { AccountGone } from './gone'
export { UsageLimited } from './limited'
export { RequestRejected } from './rejected'
export { StreamStalled } from './stall'
export { statelessCaps, ThreadLost } from './threads'
export { busyStatus, DROPPED_CODES, ProviderTrouble, RATE_LIMITED } from './trouble'
export { APP_TOOL_TIMEOUT_MS, loadedTools, toolFingerprint } from './tools'
export type * from './usage'
export { cacheLifetimes, writtenTtl } from './usage'
export { sameReset, windowText } from './window'

export interface SavedKey {
  key: string
  baseUrl?: string
}

export interface ApiKeys {
  key(account: KeyKind): SavedKey | undefined
}

export const llm = service<LLM>('llm')
export const apiKeys = service<ApiKeys>('apiKeys')
export const llmPlans = service<Plans>('llmPlans')

export const llmEvent = event<(event: LLMEvent, session: Session) => void>('llm.event')
export const llmLimits = event<(limits: Limits) => void>('llm.limits')
export const llmModels = event<() => void>('llm.models')

export const llmLimitsWire = wireEvent<Limits>('llm.limits')
export const loginChange = wireEvent<LoginState>('login.change')

export const helloLimits = helloField<Limits>('limits')
export const helloAllLimits = helloField<Limits[]>('allLimits')

const account = schema(z => z.object({ account: z.string() }))
const source = schema(z => z.object({ source: z.string() }))
const model = schema(z => z.object({ model: z.string() }))
const login = type<LoginState>()

export const limitsRefresh = request('limits.refresh', { input: z => z.object({}), output: type<Limits | undefined>() })

export const loginStatus = request('login.status', { input: z => z.object({}), output: login, callers: 'any' })
export const loginStart = request('login.start', { input: z => account(z).extend({ anyway: z.boolean().optional() }), output: login, callers: 'any' })
export const loginFinish = request('login.finish', { input: z => account(z).extend({ code: z.string() }), output: login, callers: 'any' })
export const loginKey = request('login.key', {
  input: z => z.object({ account: z.enum(['anthropic', 'openai', 'openrouter']), key: z.string(), baseUrl: z.string().optional() }),
  output: login,
  callers: 'any',
})
export const loginServer = request('login.server', {
  input: z => z.object({
    id: z.string().optional(),
    name: z.string(),
    url: z.string(),
    key: z.string().optional(),
    provider: z.enum(['ollama', 'lmstudio', 'server']).optional(),
  }),
  output: login,
  callers: 'any',
})
export const loginDetect = request('login.detect', { input: z => z.object({}), output: type<DetectedServer[]>(), callers: 'any' })
export const loginAdd = request('login.add', { input: account, output: type<string>(), callers: 'any' })
export const loginRename = request('login.rename', { input: z => account(z).extend({ name: z.string().trim().min(1).max(60) }), output: login, callers: 'any' })
export const loginCancel = request('login.cancel', { input: account, output: login, callers: 'any' })
export const loginLogout = request('login.logout', { input: account, output: login, callers: 'any' })
export const loginShared = request('login.shared', { input: z => account(z).extend({ shared: z.boolean() }), output: login, callers: 'any' })

export const modelsCatalog = request('models.catalog', { input: source, output: type<ModelInfo[]>() })
export const modelsPref = request('models.pref', {
  input: z => model(z).extend({ hidden: z.boolean().optional(), favourite: z.boolean().optional() }),
  output: type<void>(),
})
export const modelsAdd = request('models.add', { input: z => source(z).extend({ name: z.string() }), output: type<ModelInfo>() })
export const modelsPrice = request('models.price', {
  input: z =>
    model(z).extend({
      price: z.object({ input: z.number().nonnegative(), output: z.number().nonnegative(), cacheRead: z.number().nonnegative(), cacheWrite: z.number().nonnegative() }),
    }),
  output: type<void>(),
  callers: 'any',
})
export const modelsRemove = request('models.remove', { input: model, output: type<void>() })
export const modelsNewModels = request('models.newModels', { input: z => source(z).extend({ mode: z.enum(['show', 'hide']) }), output: type<void>() })
export const modelsSeen = request('models.seen', { input: source, output: type<void>() })
export const modelsRefresh = request('models.refresh', { input: z => z.object({ source: z.string().optional() }), output: type<void>() })
