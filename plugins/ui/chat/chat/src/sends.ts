import type { Entry } from '@sand/chats/contract'
import type { Sending } from '@sand/composer/contract'
import type { OutboxItem, Thread } from '@sand/web-client/contract'

function first(seen: Set<string>, id?: string) {
  if (!id) return true
  if (seen.has(id)) return false
  seen.add(id)
  return true
}

function savedSends(path: Entry[]) {
  const requests = new Set<string>()
  const entries = path.filter(entry => first(requests, entry.clientRequestId))
  return { entries, requests }
}

function remainingSends(thread: Pick<Thread, 'id' | 'pending'>, saved: ReadonlySet<string>, sending: Sending[], outbox: OutboxItem[]) {
  const seen = new Set<string>()
  const visible = (id?: string) => (!id || !saved.has(id)) && first(seen, id)
  const pending = thread.pending.filter(item => visible(item.clientRequestId))
  const local = sending.filter(item => item.conversation === thread.id && visible(item.id))
  const queued = outbox.filter(item => item.session === thread.id && visible(item.id))
  return { pending, local, queued }
}

export { remainingSends, savedSends }
