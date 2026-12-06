import type { AppAsk, AppSetup } from '@sand/accounts/contract'
import { type Block, textOf, type Message } from '@sand/chats/contract'
import { mkdir, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const AGENT = 'sand-aside'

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

const WRITE_ATTEMPTS = 3

const WRITE_RETRY_MS = 25

const RETRYABLE_WRITE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

const SPEAKERS: Record<Message['role'], string> = { user: 'User', assistant: 'Assistant' }

const writing = new Map<string, Promise<void>>()

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

function readText(file: string): Promise<string | undefined> {
  return Bun.file(file)
    .text()
    .catch(() => undefined)
}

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

async function moveIntoPlace(tmp: string, file: string, attempt = 1): Promise<void> {
  try {
    await rename(tmp, file)
  } catch (error) {
    if ((await readText(file)) === AGENT_FILE) return
    const code = errorCode(error)
    if (!code || !RETRYABLE_WRITE_CODES.has(code) || attempt >= WRITE_ATTEMPTS) throw error
    await Bun.sleep(WRITE_RETRY_MS)
    await moveIntoPlace(tmp, file, attempt + 1)
  }
}

async function writeAgentFile(file: string): Promise<void> {
  if ((await readText(file)) === AGENT_FILE) return
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${crypto.randomUUID()}.tmp`
  await Bun.write(tmp, AGENT_FILE)
  try {
    await moveIntoPlace(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

function ensureAgentFile(file: string): Promise<void> {
  const pending = writing.get(file)
  if (pending) return pending
  const run = writeAgentFile(file).finally(() => {
    if (writing.get(file) === run) writing.delete(file)
  })
  writing.set(file, run)
  return run
}

async function asideSetup({ model }: AppSetup, workspace: string): Promise<AppSetup> {
  await ensureAgentFile(join(workspace, '.agents', 'agents', `${AGENT}.md`))
  return { model, effort: EFFORT, system: '', tools: [], cwd: workspace, persist: false }
}

export { AGENT, asidePrompt, asideSetup }
