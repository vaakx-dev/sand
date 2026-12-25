import { llm, llmModels } from '@sand/accounts/contract'
import { agentSchedules } from '@sand/agent-schedule/contract'
import { type AgentCreateInput, type AgentSummary, agents } from '@sand/agents/contract'
import { inSandbox } from '@sand/boot'
import { sessions, type Session } from '@sand/chats/contract'
import { cli, pluginProblems, sandConfig, setTomlValues } from '@sand/config/contract'
import { notify } from '@sand/devices-notify/contract'
import { savedFolders } from '@sand/folders/contract'
import type { RouteCaller } from '@sand/host-gateway/contract'
import { type Caller, createHandlers, type HelloField, type Request, type WireEvent } from '@sand/host-hub/contract'
import { hostChannel, runtime } from '@sand/host-runtimes/contract'
import { media } from '@sand/media/contract'
import { memory } from '@sand/memory/contract'
import { modelSettings } from '@sand/model/contract'
import { type LocalCopy, type ProjectFiles, projectFiles } from '@sand/project/contract'
import { replayRequests, type Source } from '@sand/replay/contract'
import { type HelloValue, type RouteHandler, server } from '@sand/server/contract'
import { type ToolContext, tools } from '@sand/tools/contract'
import { turns } from '@sand/engine/contract'
import { type Context, createApp, scopeError, type ContextCore, type Service } from 'drydock'
import { removeFolder } from '@sand/util/fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { foldersStub, type TestFolder } from './folders'
import type { TestHost } from './host'
import { Plugins, type PluginOptions } from './plugins'
import { userAuthFile, userPlugins } from './user'

const builtins = resolve(import.meta.dir, '..', '..', '..', 'plugins')

const plugins = ['core/paths', 'core/media', 'core/ledger', 'core/chats', 'core/accounts', 'agent/tools', 'agent/prompt', 'agent/compaction', 'agent/model', 'agent/engine', 'agent/provider-threads', 'agent/orchestrator']

const liveSources = ['core/claude-code', 'core/codex']

const readyMs = 60_000

const need = <T>(app: ContextCore, token: Service<T>) => {
  const found = app.get(token)
  if (!found) throw new Error(`${token.id} did not start`)
  return found
}

const modelsReady = (app: ContextCore, ids: string[]) =>
  new Promise<void>((resolve, reject) => {
    const missing = () => ids.filter(id => !app.get(llm)?.find?.(id))
    const timer = setTimeout(() => {
      stop()
      reject(new Error(`sand never offered ${missing().join(', ')}; sign in to their accounts in your sand`))
    }, readyMs)
    const check = () => {
      if (missing().length) return
      clearTimeout(timer)
      stop()
      resolve()
    }
    const stop = app.on(llmModels, check)
    check()
  })

interface Models {
  ids: string[]
  replay?: Source[]
}

const signedIn = (sources: Source[]) =>
  Object.fromEntries(sources.flatMap(source => (source.api ? [[source.id, { type: 'oauth', access: 'replay', refresh: 'replay', expires: 8e15 }]] : [])))

const tomlValue = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(', ')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const fields = Object.entries(value).filter(([, field]) => field !== undefined)
  return `{ ${fields.map(([key, field]) => `${JSON.stringify(key)} = ${tomlValue(field)}`).join(', ')} }`
}

const settings = (sources: Source[], config: string) =>
  `[plugins.server]
enabled = false

[plugins.codex]
enabled = false

[plugins.claude-code]
enabled = false

[plugins.replay]
sources = ${tomlValue(sources)}

${config}
`

const noHost = () => Promise.reject(new Error('No host in tests'))

const hostStubs = (app: Context) => {
  app.provide(runtime, { id: 'test', access: () => 'denied', caller: () => undefined, listening() {}, swap: noHost, handed() {}, owns: () => true })
  app.provide(hostChannel, { call: noHost, ask: noHost, on: () => () => {} })
}

const loadPlugins = async (app: Context, { replay }: Models, extra: string[], options: PluginOptions) => {
  const own = new Plugins({ app, builtins, place: 'runtime', options: replay ? { ...options, replay: { sources: replay } } : options })
  const users = replay ? [] : await userPlugins(builtins)
  for (const [id, entry] of users) own.mount(id, entry)
  await own.load([...plugins, ...(replay ? [] : liveSources), ...extra, ...(replay ? ['core/replay'] : [])])
  await own.start()
}

const loadConfig = async (app: Context, home: string, sources: Source[], config: string) => {
  await Bun.write(join(home, 'sand.toml'), settings(sources, config))
  hostStubs(app)
  app.load(join(builtins, 'core', 'config', 'src', 'index.ts'))
}

const copiesStub = (projects: TestProject[]): ProjectFiles => ({
  copies: () => projects,
  ofFolder: (folder: string) => projects.find(copy => resolve(folder).startsWith(resolve(copy.path)))?.project ?? null,
  name: project => projects.find(copy => copy.project === project)?.name,
})

const boot = async (app: Context, home: string, models: Models, { plugins: extra = [], options = {}, projects = [], folders = [], sections = {}, config }: SandOptions) => {
  if (models.replay) await Bun.write(join(home, 'auth.json'), JSON.stringify(signedIn(models.replay)))
  const places = (models.replay ?? []).flatMap(({ id, of, label = id }) => (of ? [{ id, plan: of, name: label }] : []))
  if (places.length) await Bun.write(join(home, 'apps', 'accounts.json'), JSON.stringify(places))
  const errors: unknown[] = []
  app.on(scopeError, (_, error) => void errors.push(error))
  const user = { home: join(home, 'user'), env: {} }
  app.provide(cli, { place: 'runtime', home, user, cwd: home, builtins, safe: config === undefined, sandbox: inSandbox(home), args: [], exit() {} })
  if (config === undefined) {
    app.provide(projectFiles, copiesStub(projects))
    if (!extra.includes('core/folders')) app.provide(savedFolders, foldersStub(home, folders))
    const path = join(home, 'sand.toml')
    app.provide(sandConfig, { path, section: name => sections[name], set: (table, values) => setTomlValues(path, table, values) })
  }
  const wire = createHandlers()
  const routes = new Map<string, RouteHandler>()
  const route = (path: string, handler: RouteHandler) => {
    routes.set(path, handler)
    return () => void routes.delete(path)
  }
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const broadcast = <P>(event: WireEvent<P>, payload: P) => {
    for (const listener of [...(listeners.get(event.id) ?? [])]) listener(payload)
  }
  const hear = <P>(event: WireEvent<P>, listener: (payload: P) => void) => {
    const heard = (payload: unknown) => listener(payload as P)
    listeners.set(event.id, (listeners.get(event.id) ?? new Set()).add(heard))
    return () => void listeners.get(event.id)?.delete(heard)
  }
  const heard = <P>(event: WireEvent<P>) =>
    new Promise<P>(resolve => {
      const stop = hear<P>(event, payload => {
        stop()
        resolve(payload)
      })
    })
  const hellos = new Map<string, HelloValue<unknown>>()
  const greet = <T>(field: HelloField<T>, value: HelloValue<T>) => {
    hellos.set(field.id, value)
    return () => void hellos.delete(field.id)
  }
  const hello = <T>(field: HelloField<T>) => hellos.get(field.id)?.() as T | undefined
  app.provide(server, { handle: wire.handle, broadcast, tell() {}, hello: greet, route, pages: () => 0, ask: wire.ask })
  await (config === undefined ? loadPlugins(app, models, extra, options) : loadConfig(app, home, models.replay ?? [], config))
  await app.settled()
  if (errors.length && config === undefined) throw errors[0]
  await modelsReady(app, models.ids)
  return { wire, routes, hear, heard, hello, userHome: user.home }
}

type TestProject = LocalCopy & { name?: string }

export interface SandOptions {
  home?: string
  plugins?: string[]
  options?: PluginOptions
  projects?: TestProject[]
  folders?: TestFolder[]
  sections?: Record<string, unknown>
  config?: string
  host?: TestHost
}

const start = async (models: Models, options: SandOptions) => {
  const shared = options.home
  const home = shared ?? mkdtempSync(join(tmpdir(), 'sand-test-'))
  const app = createApp()
  const link = options.host?.link()
  if (link) app.provide(hostChannel, link.channel)
  const stop = async () => {
    await app.dispose()
    link?.close()
    if (!shared) await removeFolder(home)
  }
  const { wire, routes, hear, heard, hello, userHome } = await boot(app, home, models, options).catch(async (error: unknown) => {
    await stop()
    throw error
  })
  const fetchAs = (caller?: RouteCaller) => async (path: string, init?: RequestInit) => {
    const url = new URL(path, 'http://sand')
    const handler = routes.get(url.pathname) ?? routes.get(url.pathname.slice(0, url.pathname.indexOf('/', 1) + 1))
    return handler ? handler(new Request(url, init), caller) : new Response('Not found', { status: 404 })
  }
  const askAs =
    (caller: Caller) =>
    <I, O>(request: Request<I, O>, input: I) =>
      wire.ask(request, input, caller)

  return {
    app,
    home,
    userHome,
    get sessions() {
      return need(app, sessions)
    },
    get turns() {
      return need(app, turns)
    },
    get llm() {
      return need(app, llm)
    },
    get media() {
      return need(app, media)
    },
    get agents() {
      return need(app, agents)
    },
    get folders() {
      return need(app, savedFolders)
    },
    get memory() {
      return need(app, memory)
    },
    get schedules() {
      return need(app, agentSchedules)
    },
    get notify() {
      return need(app, notify)
    },
    problems: () => pluginProblems(app),
    chat(model: string): Session {
      const session = need(app, sessions).thread(home)
      need(app, modelSettings).change(session, { model })
      return session
    },
    agent(input: AgentCreateInput): AgentSummary {
      return need(app, agents).create(input)
    },
    requests: (source: string) => need(app, replayRequests).bodies(source),
    native: (source: string) => need(app, replayRequests).native(source),
    ask: askAs({ device: 'page', kind: 'browser' }),
    hear,
    heard,
    hello,
    askAs,
    fetch: fetchAs(),
    fetchAs,
    tool(name: string, run: (input: Record<string, unknown>, context: ToolContext) => string | Promise<string>) {
      need(app, tools).register({ name, description: name, input: z.record(z.string(), z.unknown()), run })
    },
    stop,
  }
}

export const startSand = (sources: Source[], options: SandOptions = {}) =>
  start({ ids: sources.flatMap(source => source.models.map(model => `${source.id}/${typeof model === 'string' ? model : model.name}`)), replay: sources }, options)

export const startLiveSand = (models: string[], options: SandOptions = {}) => start({ ids: models }, { ...options, options: { ...options.options, accounts: { auth_file: userAuthFile(), ...options.options?.accounts } } })

export type Sand = Awaited<ReturnType<typeof startSand>>

export { serverCommand, watchFileCommand } from './commands'
export { type TestFolder } from './folders'
export { startHost, type TestHost } from './host'
export { pairPcs } from './pcs'
