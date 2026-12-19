import type { AppTurn } from '@sand/accounts/contract'
import type { Listed } from '@sand/app-plan'
import { listConversations } from './list'
import { readTurns } from './read'

export type WorkerRequest =
  | { type: 'list'; id: number; folder?: string }
  | { type: 'read'; id: number; path: string; mtimeMs: number }

export type WorkerReply =
  | { type: 'list'; id: number; ok: true; listed: Listed[] }
  | { type: 'read'; id: number; ok: true; turns: AppTurn[] }
  | { type: 'error'; id: number; ok: false; message: string }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  if (data.type === 'list') {
    try {
      const listed = await listConversations(data.folder)
      const reply: WorkerReply = { type: 'list', id: data.id, ok: true, listed }
      postMessage(reply)
    } catch (error) {
      const reply: WorkerReply = { type: 'error', id: data.id, ok: false, message: errorMessage(error) }
      postMessage(reply)
    }
    return
  }
  try {
    const reply: WorkerReply = { type: 'read', id: data.id, ok: true, turns: readTurns(data.path, data.mtimeMs) }
    postMessage(reply)
  } catch (error) {
    const reply: WorkerReply = { type: 'error', id: data.id, ok: false, message: errorMessage(error) }
    postMessage(reply)
  }
}
