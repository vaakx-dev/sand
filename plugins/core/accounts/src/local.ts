import { wellFormed } from '@sand/util'
import type { AppTurn, EffortLevel, LLMEvent, LLMRequest, ModelInfo, ModelPrice, PastTurn } from './contract'
import type { Bridges } from './apps/bridges'
import type { Accounts } from './auth/accounts'
import { signInError } from './auth/kinds'
import type { PlanRegistry } from './auth/plans'
import type { Catalog } from './catalog'
import { qualify } from './catalog/build'
import { localMeta, sourceRef } from './catalog/sources'
import type { SourceMeta } from './catalog/types'
import { viewOf } from './catalog/view'
import type { Claude } from './claude/client'
import type { Compat } from './compat/client'
import type { CompatTarget } from './compat/target'
import type { LimitStore } from './limits'
import type { OpenAI } from './openai/client'
import { troubleOf } from './trouble'

const levels: EffortLevel[] = [
  { id: 'none', label: 'None' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra high' },
  { id: 'max', label: 'Max' },
]

const openRouterBase = 'https://openrouter.ai/api/v1'

interface LocalOptions {
  accounts: Accounts
  plans: PlanRegistry
  catalog: Catalog
  claude: Claude
  openai: OpenAI
  compat: Compat
  bridges: Bridges
  limits: LimitStore
}

export type LocalLLM = ReturnType<typeof createLocal>

export const createLocal = ({ accounts, plans, catalog, claude, openai, compat, bridges, limits }: LocalOptions) => {
  const view = viewOf({ entries: catalog.entries, accounts: catalog.entries, label: accounts.planLabel })
  const signedInPlans = () => plans.list().filter(plan => accounts.signedIn(plan.id))
  const allLimits = () => Object.values(limits.all()).filter(found => accounts.signedIn(found.source))
  const firstLimits = () => signedInPlans().flatMap(plan => limits.all()[plan.id] ?? [])[0]

  const target = async (meta: SourceMeta, model: ModelInfo, name: string): Promise<CompatTarget> => {
    const common = { model: name, name: meta.label, efforts: model.efforts, images: !!model.images }
    if (meta.kind === 'server') {
      const server = accounts.server(meta.id)
      if (!server) throw signInError(meta.label)
      return { ...common, base: server.url, ...(server.key && { key: server.key }) }
    }
    const credential = await accounts.auth(meta.id)
    if (credential.type !== 'api_key') throw signInError(meta.label)
    return { ...common, base: credential.base_url ?? openRouterBase, key: credential.key }
  }

  const route = async function* (meta: SourceMeta, model: ModelInfo, request: LLMRequest, signal?: AbortSignal, caller?: string): AsyncIterable<LLMEvent> {
    const name = model.name ?? model.id
    const sent = { ...wellFormed(request), model: name }
    const app = plans.app(meta.id)
    if (app) yield* bridges.stream(app, sent, signal, caller)
    else if (meta.api === 'anthropic') yield* claude.stream(meta.id, sent, model, signal)
    else if (meta.api === 'openai') yield* openai.stream(meta.id, sent, model, signal)
    else yield* compat.stream(await target(meta, model, name), sent, signal)
  }

  const planUsage = async (id: string) => {
    const app = plans.app(id)
    if (app) return app.usage?.()
    const plan = plans.api(id)
    if (!plan?.usage) return undefined
    const credential = await accounts.auth(id)
    return credential.type === 'oauth' ? plan.usage(credential) : undefined
  }

  const pastTurnsOf = async (id: string, since: number, signal?: AbortSignal): Promise<PastTurn[]> => {
    const meta = localMeta(accounts, id)
    const app = plans.app(id)
    if (!meta || !app?.history) return []
    const turns = await app.history(since, signal).catch((): AppTurn[] => [])
    const tags = sourceRef(meta)
    return turns.map(({ session, model, ...turn }: AppTurn) => ({ ...tags, ...turn, model: qualify(meta.kind, model), native: session }))
  }

  const pastTurns = async (since: number, signal?: AbortSignal) => {
    await accounts.ready
    const found = await Promise.all(signedInPlans().map(plan => pastTurnsOf(plan.id, since, signal)))
    return found.flat()
  }

  const PROBE_TIMEOUT_MS = 20_000
  let pendingRefresh: Promise<ReturnType<typeof firstLimits>> | undefined

  const withTimeout = <T>(work: Promise<T>): Promise<T | undefined> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      work,
      new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), PROBE_TIMEOUT_MS)
        timer.unref?.()
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer)
    })
  }

  const checkUsage = async (id: string) => {
    const found = await withTimeout(planUsage(id))
    if (found?.windows.length) limits.save(id, found)
  }

  const runRefreshLimits = async () => {
    await accounts.ready
    await Promise.allSettled(signedInPlans().map(plan => checkUsage(plan.id)))
    return firstLimits()
  }

  return {
    view,
    models: view.models,
    levels: () => levels,
    async *stream(request: LLMRequest, signal?: AbortSignal, caller?: string): AsyncIterable<LLMEvent> {
      await Promise.all([accounts.ready, catalog.ready])
      const model = view.resolve(request.model)
      const meta = model?.source ? view.entry(model.source)?.meta : undefined
      if (!model || !meta) throw view.missing(request.model)
      const source = sourceRef(meta)
      try {
        for await (const event of route(meta, model, request, signal, caller)) {
          if (event.type === 'start') yield { ...event, model: model.id }
          else yield event.type === 'done' ? { ...event, source } : event
        }
      } catch (error) {
        throw signal?.aborted ? error : troubleOf(meta.label, error)
      }
    },
    release: bridges.release,
    limits: firstLimits,
    allLimits,
    pastTurns,
    price: (model: string): ModelPrice | undefined => catalog.price(view.find(model)?.id ?? model),
    refreshLimits() {
      pendingRefresh ??= runRefreshLimits().finally(() => {
        pendingRefresh = undefined
      })
      return pendingRefresh
    },
  }
}
