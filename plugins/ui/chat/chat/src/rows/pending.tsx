import { pcs, wire } from '@sand/devices-contract'
import { toastsOf } from '@sand/toasts/contract'
import type { PendingItem } from '@sand/engine/contract'
import type { Sending } from '@sand/composer/contract'
import { outbox, type Outbox, type OutboxItem, type Thread } from '@sand/web-client/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { type Entry, promptContent, userParts } from '@sand/chats/contract'
import type { Row, Rows } from '@sand/transcript/contract'
import type { ChatContext } from '../context'
import { remainingSends } from '../sends'

interface Shown {
  item: Pick<PendingItem, 'id' | 'prompt' | 'at'> & Partial<Pick<PendingItem, 'origin'>>
  caption?: string | (() => string)
  look?: string
  actions: MenuAction[]
  inline: MenuAction[]
}

function waiting(item?: PendingItem) {
  return item?.kind === 'queue' && !item.held
}

function captionOf(thread: Thread, item: PendingItem, next?: PendingItem) {
  if (item.held) return 'Held — the turn stopped before this was sent'
  if (!waiting(item) || waiting(next)) return
  return thread.running ? 'Queued for after this turn' : 'Starts as soon as this chat can run'
}

const removeAction = (ctx: ChatContext, thread: Thread, pending: PendingItem): MenuAction => ({
  id: 'remove',
  label: 'Remove',
  icon: 'x',
  group: 'remove',
  danger: true,
  run: () => toastsOf(ctx).attempt('Couldn’t remove the message', () => ctx.turns.withdraw(thread.id, pending.id)),
})

const resumeAction = (ctx: ChatContext, thread: Thread, pending: PendingItem): MenuAction => ({
  id: 'resume',
  label: thread.running ? 'Resume' : 'Send now',
  icon: 'up',
  run: () => toastsOf(ctx).attempt('Couldn’t send the message', () => ctx.turns.hold(thread.id, pending.id, false)),
})

const retryOutboxAction = (box: Outbox, item: OutboxItem): MenuAction => ({
  id: 'retry',
  label: 'Retry',
  icon: 'up',
  run: () => void box.send(item.id),
})

const cancelOutboxAction = (box: Outbox, item: OutboxItem): MenuAction => ({
  id: 'cancel',
  label: 'Cancel',
  icon: 'x',
  group: 'remove',
  danger: true,
  run: () => box.cancel(item.id),
})

const note = (ctx: ChatContext, caption: string | (() => string), inline: MenuAction[]) => () => {
  const { linkButton, metaLine } = ctx.kit
  return (
    <div className="flex min-w-0 items-center gap-3 px-1">
      {metaLine(caption)}
      {inline.map(action => linkButton({ class: 'text-xs', onClick: () => void action.run() }, action.label))}
    </div>
  )
}

const shownOf = (ctx: ChatContext, thread: Thread, item: PendingItem, next?: PendingItem): Shown => {
  const inline = item.held ? [resumeAction(ctx, thread, item)] : []
  return { item, caption: captionOf(thread, item, next), inline, actions: [...inline, removeAction(ctx, thread, item)] }
}

const sendingOf = (sending: Sending): Shown => {
  const retry = sending.actions.find(action => action.id === 'retry')
  return {
    item: sending,
    caption: sending.caption,
    look: sending.failed ? 'failed' : 'sending',
    actions: sending.actions,
    inline: retry ? [retry] : [],
  }
}

const outboxOf = (ctx: ChatContext, box: Outbox, item: OutboxItem): Shown => {
  const busy = box.sending(item.id)
  if (busy) return { item, caption: 'Sending…', look: 'sending', actions: [], inline: [] }
  const ready = ctx.get(wire)?.ready(item.pc) ?? true
  const cancel = cancelOutboxAction(box, item)
  if (!ready) {
    const pcName = ctx.get(pcs)?.name(item.pc) ?? 'this PC'
    return { item, caption: `Waiting for ${pcName}`, look: 'offline', actions: [cancel], inline: [cancel] }
  }
  const retry = retryOutboxAction(box, item)
  const caption = item.error ? `Couldn’t send: ${item.error}` : 'Not sent'
  return { item, caption, look: `failed:${item.error ?? ''}`, actions: [retry, cancel], inline: [retry, cancel] }
}

const rowsOf = (ctx: ChatContext, session: string, { item, caption, look, actions, inline }: Shown, rows: Rows): Row[] => {
  const entry: Entry = { id: item.id, session, parent: null, at: item.at, type: 'message', data: null, seq: 0 }
  const key = [item.id, look ?? caption, ...actions.map(action => action.label)].filter(Boolean).join(':')
  const parts = ctx.transcriptParts.prompt(entry, userParts({ role: 'user', content: promptContent(item.prompt) }))
  const last = parts.findLastIndex(part => part.kind === 'user' || part.kind === 'custom')
  return parts.flatMap((part, index) => {
    const pending = { actions, note: index === last && caption ? note(ctx, caption, inline) : undefined }
    if (part.kind === 'user') return rows.item({ ...part, key, origin: item.origin }, pending)
    if (part.kind === 'custom') return rows.item({ ...part, key: `${part.key}:${key}` }, pending)
    return rows.item(part)
  })
}

export const outboxForThread = (ctx: ChatContext, thread: Thread): OutboxItem[] => {
  const box = ctx.get(outbox)
  if (!box) return []
  return box.list(thread.device).filter(item => item.session === thread.id)
}

export const sendingRows = (ctx: ChatContext, session: string, rows: Rows, sending: Sending[] = []): Row[] =>
  sending.filter(found => found.conversation === session).flatMap(found => rowsOf(ctx, session, sendingOf(found), rows))

export const pendingRows = (ctx: ChatContext, thread: Thread, rows: Rows, saved: ReadonlySet<string>, sending: Sending[] = []): Row[] => {
  const box = ctx.get(outbox)
  const { pending, local, queued } = remainingSends(thread, saved, sending, box?.list(thread.device) ?? [])
  return [
    ...pending.flatMap((item, index) => rowsOf(ctx, thread.id, shownOf(ctx, thread, item, pending[index + 1]), rows)),
    ...local.flatMap(item => rowsOf(ctx, thread.id, sendingOf(item), rows)),
    ...queued.flatMap(item => rowsOf(ctx, thread.id, outboxOf(ctx, box!, item), rows)),
  ]
}
