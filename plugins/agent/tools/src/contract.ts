import type { ToolSpec } from '@sand/accounts/contract'
import { type Block, type Message, secretMark, type ToolCallBlock, type ToolResultBlock, type ToolResultContent } from '@sand/chats/contract'
import type { Conversation, ConversationRole, WaitReason } from '@sand/engine/contract'
import { request, type, wireEvent } from '@sand/host-hub/contract'
import { event, service, type Dispose } from 'drydock'
import type { output, ZodType } from 'zod'

export interface ToolContext {
  cwd: string
  signal: AbortSignal
  messaged: AbortSignal
  conversation: Conversation
  call: ToolCallBlock
  turn: string
  progress(text: string): void
  wait(reason: WaitReason): Dispose
}

export type ToolOutput = string | ToolResultContent[]

export const needs = ['thread', 'folder', 'pc', 'computer'] as const

export type Need = (typeof needs)[number]

export type Offer = (conversation: Conversation) => readonly Need[]

export const effects = ['read', 'write', 'run', 'send', 'spend', 'delete'] as const

export type Effect = (typeof effects)[number]

export const uses = ['login', 'agents'] as const

export type Use = (typeof uses)[number]

export interface Act {
  effect: Effect
  paths?: string[]
  summary?: string
  uses?: Use
}

export interface Hint {
  tools: string[]
  purpose: string
}

export interface Tool<S extends ZodType = ZodType> {
  name: string
  description: string
  secret?: string[]
  environment?: string
  group?: string
  always?: readonly ConversationRole[]
  parallel?: boolean | 'immediate'
  timeoutMs?: number
  input: S
  needs?: Need[]
  effect?: Effect
  act?(input: output<S>, conversation: Conversation): Act
  active?(conversation: Conversation): boolean
  hint?(input: output<S>, conversation: Conversation): Hint | undefined
  replaces?: string[]
  relay?: boolean
  run(input: output<S>, context: ToolContext): ToolOutput | Promise<ToolOutput>
}

export interface ToolMeta {
  name: string
  group?: string
  needs?: readonly Need[]
  effect?: Effect
}

export type Gate = (act: Act, tool: Tool, context: ToolContext) => Promise<string | undefined>

export type Allow = (tool: ToolMeta, conversation: Conversation, act?: Act) => boolean

export type DefaultLoad = (tool: ToolMeta, conversation: Conversation) => ToolLoad | undefined

export const findName = 'find_tools'

export const messagedNote = 'Stopped waiting because a message came in; it follows.'

export type ToolLoad = 'always' | 'on-demand' | 'off'

export interface ToolGroup {
  name: string
  label: string
  summary: string
  load: ToolLoad
}

export interface GroupState extends ToolGroup {
  chosen: ToolLoad
  tools: string[]
}

export type Secrets = ReadonlyMap<string, readonly string[]>

const withoutSecrets = (input: unknown, fields: readonly string[]) =>
  input && typeof input === 'object' && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input).map(([key, value]) => [key, fields.includes(key) && value !== null ? secretMark : value]))
    : input

export const concealBlock = <B extends Block>(block: B, secrets: Secrets): B => {
  const fields = block.type === 'tool_call' ? secrets.get(block.name) : undefined
  if (block.type !== 'tool_call' || !fields) return block
  return { ...block, input: withoutSecrets(block.input, fields), ...(block.malformed !== undefined && { malformed: secretMark }) }
}

export const conceal = (message: Message, secrets: Secrets): Message => {
  if (!message.content.some(block => block.type === 'tool_call' && secrets.has(block.name))) return message
  return { ...message, content: message.content.map(block => concealBlock(block, secrets)) }
}

export interface Tools {
  register(tool: Tool): Dispose
  secrets(): Secrets
  group(group: ToolGroup): Dispose
  offer(offer: Offer): Dispose
  gate(gate: Gate): Dispose
  restrict(allow: Allow): Dispose
  defaults(resolver: DefaultLoad): Dispose
  groups(): GroupState[]
  choose(group: string, load: ToolLoad): Promise<void>
  specs(messages: Message[], conversation: Conversation): ToolSpec[]
  notes(conversation: Conversation): string[]
  names(conversation: Conversation): string[]
  parallel(call: ToolCallBlock, conversation: Conversation): Tool['parallel']
  effect(call: ToolCallBlock, conversation: Conversation): Effect | undefined
  run(call: ToolCallBlock, context: Omit<ToolContext, 'call'>): Promise<ToolResultBlock>
}

export const tools = service<Tools>('tools')

export const toolsChange = event<() => void>('tools.change')

export const toolsChangeWire = wireEvent<GroupState[]>('tools.change')

export const toolsGroups = request('tools.groups', { input: z => z.object({}), output: type<GroupState[]>() })
export const toolsChoose = request('tools.choose', {
  input: z => z.object({ group: z.string(), load: z.enum(['always', 'on-demand', 'off']) }),
  output: type<GroupState[]>(),
})
