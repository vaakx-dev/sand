import type { AppAsk, AppSetup } from '@sand/accounts/contract'
import { type Block, textOf, type Message } from '@sand/chats/contract'
import { ASIDE_AGENT, ensureAgentFile } from './agents'

const AGENT = ASIDE_AGENT

const AGENT_FILE = `---
name: ${AGENT}
description: Answers one question about the end of a chat in a single short reply
excludeDefaultComponents: true
tools: []
---
You see the end of a chat between a user and an AI assistant, then one question about it. Answer the question in one short reply, using only what the chat shows.
`

const EFFORT = 'low'

const RECENT_CHARS = 8_000

const TOOL_DETAIL_KEYS = ['path', 'command', 'pattern', 'query', 'url', 'title']

const TOOL_DETAIL_CHARS = 60

const SPEAKERS: Record<Message['role'], string> = { user: 'User', assistant: 'Assistant' }

function toolDetail(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const entries = new Map(Object.entries(input))
  for (const key of TOOL_DETAIL_KEYS) {
    const value = entries.get(key)
    if (typeof value !== 'string') continue
    const line = value.replace(/\s+/g, ' ').trim()
    if (line) return line.length <= TOOL_DETAIL_CHARS ? line : `${line.slice(0, TOOL_DETAIL_CHARS - 1)}…`
  }
  return ''
}

function toolSummary(blocks: Block[]): string {
  const calls = blocks.flatMap(block => {
    if (block.type !== 'tool_call') return []
    const detail = toolDetail(block.input)
    return [detail ? `${block.name}(${detail})` : block.name]
  })
  return calls.length ? `[tools: ${calls.join(', ')}]` : ''
}

function said(message: Message): string[] {
  const parts = [textOf(message.content).trim(), toolSummary(message.content)].filter(Boolean)
  return parts.length ? [`${SPEAKERS[message.role]}: ${parts.join('\n')}`] : []
}

function recentChat(messages: Message[]): string {
  return messages.flatMap(said).join('\n\n').slice(-RECENT_CHARS)
}

function asidePrompt({ question, messages }: AppAsk): string {
  return `<chat>\n${recentChat(messages)}\n</chat>\n\n${question}`
}

async function asideSetup({ model }: AppSetup, workspace: string): Promise<AppSetup> {
  await ensureAgentFile(workspace, AGENT, AGENT_FILE)
  return { model, effort: EFFORT, system: '', tools: [], cwd: workspace, persist: false }
}

export { AGENT, asidePrompt, asideSetup }
