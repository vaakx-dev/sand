import { mkdir, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const SESSION_AGENT = 'sand'

const ASIDE_AGENT = 'sand-aside'

const SESSION_AGENT_FILE = `---
name: ${SESSION_AGENT}
description: Runs sand sessions with sand's own prompt and MCP tools
excludeDefaultComponents: true
tools: []
---
`

const WRITE_ATTEMPTS = 3

const WRITE_RETRY_MS = 25

const RETRYABLE_WRITE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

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

async function moveIntoPlace(tmp: string, file: string, content: string, attempt = 1): Promise<void> {
  try {
    await rename(tmp, file)
  } catch (error) {
    if ((await readText(file)) === content) return
    const code = errorCode(error)
    if (!code || !RETRYABLE_WRITE_CODES.has(code) || attempt >= WRITE_ATTEMPTS) throw error
    await Bun.sleep(WRITE_RETRY_MS)
    await moveIntoPlace(tmp, file, content, attempt + 1)
  }
}

async function writeAgentFile(file: string, content: string): Promise<void> {
  if ((await readText(file)) === content) return
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${crypto.randomUUID()}.tmp`
  await Bun.write(tmp, content)
  try {
    await moveIntoPlace(tmp, file, content)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

function ensureAgentFile(workspace: string, name: string, content: string): Promise<void> {
  const file = join(workspace, '.agents', 'agents', `${name}.md`)
  const pending = writing.get(file)
  if (pending) return pending
  const run = writeAgentFile(file, content).finally(() => {
    if (writing.get(file) === run) writing.delete(file)
  })
  writing.set(file, run)
  return run
}

function ensureSessionAgent(workspace: string): Promise<void> {
  return ensureAgentFile(workspace, SESSION_AGENT, SESSION_AGENT_FILE)
}

export { ASIDE_AGENT, ensureAgentFile, ensureSessionAgent, SESSION_AGENT }
