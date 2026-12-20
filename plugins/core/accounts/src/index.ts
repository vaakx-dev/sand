import { cli, sandConfig } from '@sand/config/contract'
import { ledger } from '@sand/ledger/contract'
import { mcpTools } from '@sand/mcp-server/contract'
import { media } from '@sand/media/contract'
import { processes } from '@sand/processes/contract'
import { server as serverService, type Server } from '@sand/server/contract'
import { apiKeys, helloAllLimits, helloLimits, llm, llmLimits, llmModels, llmPlans, loginChange, type Limits, type LoginSharePc } from './contract'
import { peers as pcLinks } from '@sand/devices-contract'
import { runtimeChanged } from '@sand/host-runtimes/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createBridges } from './apps/bridges'
import { createAccounts } from './auth/accounts'
import { appStatusFile } from './auth/app-status'
import { createLogin } from './auth/login'
import { readPlaces } from './auth/places'
import { createPlans } from './auth/plans'
import { createCatalog } from './catalog'
import { PriceList, priceSchema } from './catalog/prices'
import { createClaude } from './claude/client'
import { createCompat } from './compat/client'
import { createLimits, createLimitsPersistence, mergeSavedLimits } from './limits'
import { mergeLLM } from './llm'
import { createLocal } from './local'
import { offerAccountTools } from './mcp/tools'
import { createOpenAI } from './openai/client'
import { createPeers } from './peers/peers'
import { serveLogin } from './serve/login'
import { serveModels } from './serve/models'
import { shareChange, shareInfo } from './share/info'
import { serveShare } from './share/routes'
import { createUsers } from './share/users'
import { loginState } from './state'

const refreshEvery = 60_000
const limitsRefreshEvery = 3 * 60_000
const discoverEvery = 6 * 3_600_000
const maxTokens = 64_000
const streamIdleMs = 20 * 60_000

export default definePlugin({
  name: 'accounts',
  inject: { cli, ledger, media, sandConfig },
  config: z
    .object({
      prices: z.record(z.string(), priceSchema).default({}),
      stream_idle_ms: z.number().int().positive().default(streamIdleMs),
      auth_file: z.string().optional(),
    })
    .default({ prices: {}, stream_idle_ms: streamIdleMs }),
  async apply(ctx, options) {
    let server: Server | undefined
    let live = true
    let onChange = () => {}
    const changed = () => {
      if (live) onChange()
    }

    const { home } = ctx.cli
    const appsFolder = join(home, 'apps')
    await mkdir(appsFolder, { recursive: true })
    const bridges = createBridges(appsFolder, tracked => ctx.get(processes)?.track(tracked))
    const statusFile = appStatusFile(appsFolder)
    const [saved, places] = await Promise.all([statusFile.read(), readPlaces(appsFolder)])
    const plans = createPlans({ saved, places, save: statusFile.write, changed, dropped: bridges.forget })
    const accounts = createAccounts(options.auth_file ?? join(home, 'auth.json'), plans, changed)
    const users = createUsers((ctx.hot.data.sharePcs ??= new Map()) as Map<string, LoginSharePc>, changed)
    const peers = createPeers({ home, media: ctx.media, links: () => ctx.get(pcLinks), changed, limitsChanged: parsed => ctx.emit(llmLimits, parsed) })
    const prices = new PriceList({
      settings: options.prices,
      config: ctx.sandConfig,
      borrowed: () => peers.list().flatMap(peer => (peer.refused ? [] : [peer.info?.userPrices ?? {}])),
      changed,
    })
    const catalog = createCatalog({ home, accounts, plans, prices, changed, report: error => ctx.report(error) })
    const login = createLogin(accounts, plans, catalog.forget)

    const limitsPersistence = createLimitsPersistence(ctx.ledger)
    const persistedLimits = limitsPersistence.load()
    const limits = createLimits({
      saved: mergeSavedLimits(persistedLimits, (ctx.hot.data.sourceLimits ?? {}) as Record<string, Limits>),
      persist: limitsPersistence.write,
      changed: (all, found) => {
        ctx.hot.data.sourceLimits = all
        ctx.emit(llmLimits, found)
      },
      report: error => ctx.report(error),
    })
    ctx.hot.data.sourceLimits = limits.all()
    const inspect = (account: string) => limits.inspect(plans.api(account))
    const claude = createClaude({ accounts, plans, media: ctx.media, maxTokens, inspect })
    const openai = createOpenAI({ accounts, plans, media: ctx.media, inspect })
    const compat = createCompat({ media: ctx.media })

    await Promise.all([accounts.ready, catalog.ready])
    const local = createLocal({ accounts, plans, catalog, claude, openai, compat, bridges, limits })
    const merged = mergeLLM(local, peers, accounts, catalog, options.stream_idle_ms, limitsPersistence.readings)
    const state = () => loginState(accounts, peers, users)
    const signature = () => JSON.stringify([merged.llm.models(), merged.llm.sources()])
    const lent = () => JSON.stringify(shareInfo(local, accounts, prices))
    let offered = signature()
    let lending = lent()
    let told = ''

    const tellBorrowers = () => {
      const now = lent()
      if (now === lending) return
      lending = now
      server?.broadcast(shareChange, undefined)
    }

    onChange = () => {
      prices.reset()
      local.view.reset()
      merged.reset()
      catalog.sync()
      const now = signature()
      if (now !== offered) {
        offered = now
        ctx.emit(llmModels)
      }
      tellBorrowers()
      const current = state()
      const shown = JSON.stringify(current)
      if (!server || shown === told) return
      told = shown
      server.broadcast(loginChange, current)
    }
    catalog.sync()

    const conflict = (account: string) => {
      if (plans.app(account)) return undefined
      const peer = peers.list().find(found => !found.refused && found.info?.accounts.some(shared => shared.id === account))
      return peer && { device: peer.pc.id, pc: peer.pc.name }
    }

    const warmLimits = () => {
      if (!live) return
      void local.refreshLimits().catch(() => {})
    }

    ctx.on(llmLimits, tellBorrowers)
    ctx.provide(llm, merged.llm)
    ctx.provide(apiKeys, { key: accounts.apiKey })
    ctx.provide(llmPlans, {
      register: plan => {
        const dispose = plans.register(plan)
        warmLimits()
        return dispose
      },
      limits: limits.save,
    })
    ctx.watch(pcLinks, found => {
      void peers.refresh()
      const recheck = (_: unknown, pc: string) => peers.recheck(pc)
      return (
        found &&
        joinDisposers(found.onOpen(peers.recheck), found.onChange(peers.linksChanged), found.on(shareChange, recheck), found.on(runtimeChanged, recheck))
      )
    })
    ctx.effect(() => {
      warmLimits()
      const peerTimer = setInterval(() => void plans.refresh(), refreshEvery)
      const limitsTimer = setInterval(warmLimits, limitsRefreshEvery)
      const discoverTimer = setInterval(() => void catalog.refresh(), discoverEvery)
      peerTimer.unref?.()
      limitsTimer.unref?.()
      discoverTimer.unref?.()
      return async () => {
        live = false
        clearInterval(peerTimer)
        clearInterval(limitsTimer)
        clearInterval(discoverTimer)
        login.dispose()
        bridges.close()
        await catalog.idle()
      }
    })
    ctx.watch(serverService, found => {
      server = found
      if (!found) return
      const forget = () => {
        server = undefined
      }
      return joinDisposers(
        forget,
        found.hello(helloLimits, () => merged.llm.limits?.(), { fresh: true }),
        found.hello(helloAllLimits, () => merged.llm.sourceLimits?.() ?? [], { fresh: true }),
        serveLogin(found, accounts, login, { plans, state, load: () => Promise.all([peers.refresh(), plans.refresh()]).then(() => {}), conflict }),
        serveModels(found, { view: merged.view, catalog, prices, refreshPeers: () => peers.refresh() }),
        serveShare(found, { local, accounts, prices, users, media: ctx.media }),
      )
    })
    ctx.watch(mcpTools, found => found && offerAccountTools(found))
  },
})
