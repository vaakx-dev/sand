import type { AppTurn } from '@sand/accounts/contract'
import type { Listed } from '@sand/app-plan'
import { listConversations } from './list'
import { readTurns } from './read'

export type WorkerRequest =
  | { type: 'list'; id: number; folder?: string }
  | { type: 'read'; id: number; path: string; mtimeMs: number }

export type WorkerReply =
  | { type: 'list'; id: number; listed: Listed[] }
  | { type: 'read'; id: number; turns: AppTurn[] }

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  if (data.type === 'list') {
    try {
      const listed = await listConversations(data.folder)
      const reply: WorkerReply = { type: 'list', id: data.id, listed }
      postMessage(reply)
    } catch {
      const reply: WorkerReply = { type: 'list', id: data.id, listed: [] }
      postMessage(reply)
    }
    return
  }
  try {
    const reply: WorkerReply = { type: 'read', id: data.id, turns: readTurns(data.path, data.mtimeMs) }
    postMessage(reply)
  } catch {
    const reply: WorkerReply = { type: 'read', id: data.id, turns: [] }
    postMessage(reply)
  }
}
