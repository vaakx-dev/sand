import type { AppTurn } from '@sand/accounts/contract'
import { Database, type Statement } from 'bun:sqlite'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATABASE_SUFFIX } from '../conversation'
import { Message } from '../wire'

interface Conversation {
  session: string
  cwd?: string
  modifiedMs: number
  stepQuery: Statement<{ metadata: Uint8Array }, [number]>
}

const MS_PER_SECOND = 1000
const NS_PER_MS = 1e6
const REQUEST = 1
const REQUEST_COUNTS = 4
const REQUEST_MODEL = 19
const REQUEST_ATTRIBUTE = 20
const COUNT_INPUT = 2
const COUNT_OUTPUT = 3
const COUNT_CACHE_READ = 5
const ATTRIBUTE_NAME = 1
const ATTRIBUTE_VALUE = 2
const LAST_STEP_ATTRIBUTE = 'last_step_index'
const STEP_STARTED = 1
const TIME_SECONDS = 1
const TIME_NANOS = 2
const TRAJECTORY_WORKSPACE = 7

function millisecondsOf(time: Message): number | undefined {
  const seconds = time.int(TIME_SECONDS)
  return seconds === undefined ? undefined : seconds * MS_PER_SECOND + (time.int(TIME_NANOS) ?? 0) / NS_PER_MS
}

function workspaceOf(database: Database): string | undefined {
  const row = database.query<{ data: Uint8Array }, []>('select data from trajectory_metadata_blob limit 1').get()
  const uri = row ? new Message(row.data).text(TRAJECTORY_WORKSPACE) : undefined
  return uri?.startsWith('file://') ? fileURLToPath(uri) : undefined
}

function stepStartedAt(stepQuery: Statement<{ metadata: Uint8Array }, [number]>, index: number): number | undefined {
  const row = stepQuery.get(index)
  const started = row ? new Message(row.metadata).child(STEP_STARTED) : undefined
  return started ? millisecondsOf(started) : undefined
}

function lastStepOf(request: Message): number | undefined {
  const attribute = request.children(REQUEST_ATTRIBUTE).find(entry => entry.text(ATTRIBUTE_NAME) === LAST_STEP_ATTRIBUTE)
  const value = attribute?.text(ATTRIBUTE_VALUE)
  return value === undefined ? undefined : Number(value)
}

function turnOf(data: Uint8Array, { session, cwd, modifiedMs, stepQuery }: Conversation): AppTurn | undefined {
  const request = new Message(data).child(REQUEST)
  const counts = request?.child(REQUEST_COUNTS)
  const model = request?.text(REQUEST_MODEL)
  if (!request || !counts || !model) return undefined
  const lastStep = lastStepOf(request)
  const startedAt = lastStep === undefined ? undefined : stepStartedAt(stepQuery, lastStep + 1)
  return {
    session,
    at: startedAt ?? modifiedMs,
    model,
    cwd,
    usage: {
      input: counts.int(COUNT_INPUT) ?? 0,
      output: counts.int(COUNT_OUTPUT) ?? 0,
      cacheRead: counts.int(COUNT_CACHE_READ) ?? 0,
      cacheWrite: 0,
    },
  }
}

function readTurns(path: string, modifiedMs: number): AppTurn[] {
  const database = new Database(path, { readonly: true })
  try {
    const rows = database.query<{ data: Uint8Array }, []>('select data from gen_metadata order by idx').all()
    if (!rows.length) return []
    const stepQuery = database.query<{ metadata: Uint8Array }, [number]>('select metadata from steps where idx = ?')
    const conversation: Conversation = { session: basename(path, DATABASE_SUFFIX), cwd: workspaceOf(database), modifiedMs, stepQuery }
    return rows.flatMap(row => turnOf(row.data, conversation) ?? [])
  } finally {
    database.close()
  }
}

export { readTurns }
