import { type AppAsk, type AppOutput, type AppSession, type AppSetup, type Effort, type PlanLimits, RATE_LIMITED, type ToolSpec } from '@sand/accounts/contract'
import { appFailure, type Bridge, fieldsOf, forkedAside, type Json, mcpBlock, mcpBridge, parts, SERVER_NAME, Turns } from '@sand/app-plan'
import type { ModelContent, StopReason } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { errorMessage } from '@sand/util'
import { configOptions, effortOption, modelOption } from './account'
import type { AcpClient, startAcp } from './acp'
import { ensureSessionAgent, SESSION_AGENT } from './agents'
import { AGENT, asidePrompt, asideSetup } from './aside'
import { readLimits } from './limits'
import { type AcpLease, type AcpPool, createAcpPool } from './pool'

interface SessionNeeds {
  media: Media
  folder?: string
  workspace: string
  agent?: string
  report(limits: PlanLimits): void
  connect: typeof startAcp
  pool?: AcpPool
}

interface Choosing {
  client: AcpClient
  sessionId: string
  created: Json
}

interface Link {
  lease: AcpLease
  client: AcpClient
  bridge?: Bridge
  sessionId: string
  effortId?: string
}

const HTTP_STATUS = /\b(?:HTTP|code) (\d{3})\b/
const RATE_LIMIT_TEXT = /rate limit|resource_exhausted/i
const QUOTA_TEXT = /quota reached|quota will reset|exhausted your capacity/i
const NOT_FOUND_TEXT = /\bNOT_FOUND\b|\b(?:HTTP|code) 404\b|Requested entity was not found/i
const INLINE_BANNER = /^\s*\n⚠(?: (.+))?$/
const EXECUTOR_FAILURE = /^failed to construct executor\b/i
const ALLOW = ['allow_always', 'allow_once']
const REJECT = ['reject_once', 'reject_always']
const MCP_CALLER = 'call_mcp_tool'
const ATTACH_ATTEMPTS = 3
const TOOLS_MISSING = `Antigravity started without sand's tools ${ATTACH_ATTEMPTS} times in a row, so sand stopped trying. Ask again to retry.`
const TOOLS_LOST = "Antigravity lost its connection to sand's tools"

const MAX_ENUM_VALUES = 6
const MAX_SHAPE_DEPTH = 2

function valueShape(schema: Json, depth: number): string {
  if (Array.isArray(schema.enum) && schema.enum.length > 0 && schema.enum.length <= MAX_ENUM_VALUES) {
    return schema.enum.map(item => JSON.stringify(item)).join('|')
  }
  if (schema.type === 'array') return `[${shapeOf(fieldsOf(schema.items), depth + 1)}]`
  if (schema.type === 'object') return shapeOf(schema, depth + 1)
  return ''
}

function shapeOf(schema: Json, depth = 0): string {
  const properties = fieldsOf(schema.properties)
  const keys = Object.keys(properties)
  if (keys.length && depth < MAX_SHAPE_DEPTH) {
    const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : [])
    const fields = keys.map(key => {
      const mark = required.has(key) ? '' : '?'
      const nested = valueShape(fieldsOf(properties[key]), depth)
      return nested ? `${key}${mark}: ${nested}` : `${key}${mark}`
    })
    return `{ ${fields.join(', ')} }`
  }
  return typeof schema.type === 'string' ? schema.type : 'any'
}

function toolSignatures(tools: ToolSpec[]): string {
  const active = tools.filter(tool => !tool.deferred || tool.deferred.found)
  if (!active.length) return ''
  const lines = active.map(tool => `- ${tool.name}: ${shapeOf(fieldsOf(tool.inputSchema))}`)
  return `\n\nSand tool arguments (so you don't need to read their schema files):\n${lines.join('\n')}`
}

function sandToolsOnly(serverName: string, tools: ToolSpec[]): string {
  return `Call sand's tools through ${MCP_CALLER} with ServerName "${serverName}" and ToolName set to the tool name below (or call mcp_${serverName}_<tool> directly if declared). Built-in Antigravity tools are turned off here, and calling one ends your turn. If a tool result says "[Resource offloaded to file:///...]", read that path with sand's read tool. Ignore any notice that your subagents and background tasks were stopped due to a server restart: it comes from Antigravity, not sand, which runs its own subagents and background tasks, so they are still running and need no new message.${toolSignatures(tools)}`
}

function serverNameFor(shared: boolean): string {
  if (!shared) return SERVER_NAME
  return `${SERVER_NAME}_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`
}

function stopReasonOf(raw: unknown): StopReason {
  return raw === 'max_tokens' ? 'max_tokens' : 'end_turn'
}

function systemPrompt(init: Json, system: string): Json {
  if (!system) return {}
  const capabilities = fieldsOf(init.agentCapabilities)
  if (fieldsOf(capabilities.sessionCapabilities).systemPrompt) return { systemPrompt: { mode: 'append', content: [{ type: 'text', text: system }] } }
  if (fieldsOf(fieldsOf(fieldsOf(capabilities._meta).antigravity).systemPrompt).append) return { _meta: { antigravity: { systemPrompt: { append: system } } } }
  return {}
}

function instructions({ system, tools }: AppSetup, serverName: string): string {
  if (!tools.length) return system
  const note = sandToolsOnly(serverName, tools)
  return system ? `${system}\n\n${note}` : note
}

function refusal(tool: string): Error {
  return new Error(`Antigravity stopped because it called its built-in ${tool} tool, which sand turns off. Ask again and it can use sand's tools.`)
}

function toolNameOf(serverName: string, name: string): string {
  return `mcp_${serverName}_${name}`
}

function permissionOption(options: unknown, allow: boolean): string | undefined {
  const entries = Array.isArray(options) ? options.map(fieldsOf) : []
  const kinds = allow ? ALLOW : REJECT
  const found = kinds.flatMap(kind => entries.filter(option => option.kind === kind && typeof option.optionId === 'string'))[0]
  return found && String(found.optionId)
}

function usageOf(raw: Json) {
  return {
    input: Number(raw.inputTokens ?? raw.input_tokens ?? 0),
    output: Number(raw.outputTokens ?? raw.output_tokens ?? 0),
    cacheRead: Number(raw.cachedReadTokens ?? raw.cache_read_tokens ?? 0),
    cacheWrite: Number(raw.cachedWriteTokens ?? raw.cache_write_tokens ?? 0),
  }
}

function reportUsage(raw: Json, output: AppOutput) {
  const usage = usageOf(raw)
  if (usage.input || usage.output || usage.cacheRead || usage.cacheWrite) output.usage(usage)
}

function promptBlocks(content: ModelContent[], media: Media) {
  const blocks = parts(content, media).map(mcpBlock)
  return blocks.length ? blocks : [{ type: 'text', text: '' }]
}

async function chooseModel({ client, sessionId, created }: Choosing, model: string) {
  const option = modelOption(configOptions(created.configOptions))
  if (option) return client.request('session/set_config_option', { sessionId, configId: option.id, value: model })
  return client.request('session/set_model', { sessionId, modelId: model })
}

function statusOf(message: string): number | undefined {
  const found = HTTP_STATUS.exec(message)?.[1]
  if (found) return Number(found)
  return RATE_LIMIT_TEXT.test(message) || QUOTA_TEXT.test(message) ? RATE_LIMITED : undefined
}

function isNotFound(message: string): boolean {
  return NOT_FOUND_TEXT.test(message)
}

function inlineErrorOf(text: string): string | undefined {
  const message = INLINE_BANNER.exec(text.trimEnd())?.[1]
  if (!message) return undefined
  return statusOf(message) !== undefined || isNotFound(message) || EXECUTOR_FAILURE.test(message) ? message : undefined
}

async function rateLimited({ folder, report }: SessionNeeds, message: string) {
  const limits = await readLimits(folder).catch(() => undefined)
  if (limits) report(limits)
  return appFailure({ message, status: RATE_LIMITED, ...(QUOTA_TEXT.test(message) && { limited: {} }), limits })
}

async function failureOf(needs: SessionNeeds, error: unknown) {
  const message = errorMessage(error)
  const status = statusOf(message)
  if (status === RATE_LIMITED) return rateLimited(needs, message)
  return appFailure({ message, ...(status && { status }) })
}

function reportContext(raw: Json, output: AppOutput) {
  const window = Number(raw.size ?? 0)
  const used = Number(raw.used ?? 0)
  if (window || used) output.context({ ...(window && { window }), ...(used && { used }) })
}

async function shut({ lease, client, bridge, sessionId }: Link) {
  bridge?.close()
  await client.request('session/close', { sessionId }).catch(() => {})
  await lease.release()
}

async function openSession(setup: AppSetup, output: AppOutput, needs: SessionNeeds, resume?: string): Promise<AppSession> {
  const turns = new Turns(output)
  const shared = needs.pool !== undefined
  const pool = needs.pool ?? createAcpPool(needs.connect, { idleMs: 0 })
  let sandTools = new Set<string>()
  let refused: string | undefined
  let activeBridge: Bridge | undefined
  let lost = false
  let pending: string | undefined = ''

  function flushText() {
    if (pending) output.text(pending)
    pending = undefined
  }

  function streamText(text: string) {
    if (pending === undefined) return output.text(text)
    if (!pending && /^\S/.test(text)) {
      pending = undefined
      return output.text(text)
    }
    pending += text
    const candidate = pending.trimEnd()
    if (candidate && !INLINE_BANNER.test(candidate)) flushText()
  }

  function onNotify(method: string, params: Json) {
    if (method !== 'session/update') return
    const update = fieldsOf(params.update)
    const content = fieldsOf(update.content)
    const text = content.type === 'text' && typeof content.text === 'string' ? content.text : undefined
    if (update.sessionUpdate === 'agent_message_chunk' && text) streamText(text)
    if (update.sessionUpdate === 'agent_thought_chunk' && text) output.thinking(text)
    if (update.sessionUpdate === 'usage_update') reportContext(update, output)
  }

  async function onRequest(method: string, params: Json): Promise<unknown> {
    if (method !== 'session/request_permission') return {}
    const tool = String(fieldsOf(params.toolCall).name)
    const allowed = tool === MCP_CALLER || sandTools.has(tool)
    if (!allowed) refused = tool
    const optionId = permissionOption(params.options, allowed)
    return { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } }
  }

  function onExit(error: Error) {
    if (lost) return
    activeBridge?.close()
    output.exit(error)
  }

  const handlers = { onNotify, onRequest, onExit }

  const toolBridge = (serverName: string) =>
    setup.tools.length
      ? mcpBridge({
          name: serverName,
          tools: setup.tools,
          media: needs.media,
          call: ({ name, input }) => {
            flushText()
            pending = ''
            return turns.call({ id: crypto.randomUUID(), name, input })
          },
        })
      : undefined

  const start = async (lease: AcpLease, bridge: Bridge | undefined, serverName: string) => {
    const { client } = lease
    const common = { cwd: setup.cwd, mcpServers: bridge ? [bridge.server] : [], ...systemPrompt(client.init, instructions(setup, serverName)) }
    if (resume) lease.bind(resume, handlers)
    const created = resume ? await client.request('session/resume', { ...common, sessionId: resume }) : await client.request('session/new', common)
    const sessionId = resume ?? String(created.sessionId ?? '')
    if (!sessionId) throw new Error('Antigravity did not return a session ID')
    if (!resume) lease.bind(sessionId, handlers)
    await chooseModel({ client, sessionId, created }, setup.model).catch(async error => {
      await client.request('session/close', { sessionId }).catch(() => {})
      throw error
    })
    return { sessionId, effortId: effortOption(configOptions(created.configOptions))?.id }
  }

  const link = async (): Promise<Link> => {
    const agent = needs.agent ?? SESSION_AGENT
    if (!needs.agent) await ensureSessionAgent(needs.workspace)
    const serverName = serverNameFor(shared)
    sandTools = new Set(setup.tools.map(tool => toolNameOf(serverName, tool.name)))
    const bridge = toolBridge(serverName)
    activeBridge = bridge
    const lease = await pool
      .acquire({
        folder: needs.folder,
        agent,
        cwd: needs.workspace,
      })
      .catch(error => {
        bridge?.close()
        throw error
      })
    const started = await start(lease, bridge, serverName).catch(async error => {
      bridge?.close()
      await lease.release()
      throw error
    })
    return { lease, client: lease.client, bridge, ...started }
  }

  const attach = async (attempt = 1): Promise<Link> => {
    const linked = await link()
    if (!linked.bridge || linked.bridge.attached()) return linked
    await shut(linked)
    if (attempt === ATTACH_ATTEMPTS) throw new Error(TOOLS_MISSING)
    return attach(attempt + 1)
  }

  const linked = await attach()
  const { client, bridge, sessionId, effortId } = linked
  let closing: Promise<void> | undefined
  const closeLink = () => (closing ??= shut(linked))
  const dropResumable = async (message: string) => {
    lost = true
    await closeLink()
    output.exit(new Error(message), { resumable: true })
  }
  void bridge?.lost.then(() => dropResumable(TOOLS_LOST))

  let effort: Effort | undefined
  const chooseEffort = async (wanted?: Effort) => {
    if (!wanted || wanted === effort || !effortId) return
    effort = wanted
    await client.request('session/set_config_option', { sessionId, configId: effortId, value: wanted }).catch(() => {})
  }
  await chooseEffort(setup.effort)

  const end = async (result: Json) => {
    const tool = refused
    refused = undefined
    const inline = pending && inlineErrorOf(pending)
    if (tool) return turns.fail(refusal(tool))
    if (inline) {
      if (isNotFound(inline)) return dropResumable(inline)
      turns.fail(await failureOf(needs, inline))
      return
    }
    flushText()
    reportUsage(fieldsOf(result.usage), output)
    turns.finish(stopReasonOf(result.stopReason))
  }

  const runPrompt = async (content: ModelContent[], wanted?: Effort) => {
    pending = ''
    try {
      await chooseEffort(wanted)
      const result = await client.request('session/prompt', { sessionId, prompt: promptBlocks(content, needs.media) })
      if (lost) return
      await end(result)
    } catch (error) {
      if (lost) return
      const message = errorMessage(error)
      if (!turns.stopping && isNotFound(message)) return dropResumable(message)
      turns.fail(turns.stopping ? error : await failureOf(needs, error))
    }
  }

  const aside = (ask: AppAsk, signal?: AbortSignal) => askAside(setup, ask, needs, signal)

  return turns.session({
    id: sessionId,
    ...(shared ? {} : { pid: client.pid }),
    aside,
    prompt: (content, wanted) => void runPrompt(content, wanted),
    stop: () => client.notify('session/cancel', { sessionId }),
    close: closeLink,
  })
}

async function askAside(setup: AppSetup, ask: AppAsk, needs: SessionNeeds, signal?: AbortSignal) {
  const asking = await asideSetup(setup, needs.workspace)
  return forkedAside(output => openSession(asking, output, { ...needs, agent: AGENT }), asidePrompt(ask), signal)
}

export { askAside, openSession }
