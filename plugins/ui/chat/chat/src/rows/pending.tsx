import { pcs, wire } from '@sand/devices-contract'
import { toastsOf } from '@sand/toasts/contract'
import type { PendingItem } from '@sand/engine/contract'
import type { Sending } from '@sand/composer/contract'
import { outbox, type Outbox, type OutboxItem, type Thread } from '@sand/web-client/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { type Entry, promptContent, userParts } from '@sand/chats/contract'
import { slot } from '@sand/web-client/web/contract'
import type { Item, Row, Rows } from '@sand/transcript/contract'
import type { ChatContext } from '../context'

type Look = 'steer' | 'waiting' | 'held'

interface Shown {
  item: Pick<PendingItem, 'id' | 'prompt' | 'at'> & Partial<Pick<PendingItem, 'origin'>>
  caption?: string | (() => string)
  look?: string
  actions: MenuAction[]
  inline: MenuAction[]
}

const captions: Record<Look, string | undefined> = {
  steer: undefined,
  waiting: 'Starts as soon as this chat can run',
  held: 'Held — the turn stopped before this was sent',
}

const lookOf = ({ kind, held }: PendingItem): Look => {
  if (held) return 'held'
  return kind === 'steer' ? 'steer' : 'waiting'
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
      {slot(metaLine(caption))}
      {slot(inline.map(action => linkButton({ class: 'text-xs', onClick: () => void action.run() }, action.label)))}
    </div>
  )
}

const shownOf = (ctx: ChatContext, thread: Thread, pending: PendingItem): Shown => {
  const look = lookOf(pending)
  const resume = look === 'held' ? resumeAction(ctx, thread, pending) : undefined
  return { item: pending, caption: captions[look], inline: resume ? [resume] : [], actions: [...(resume ? [resume] : []), removeAction(ctx, thread, pending)] }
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
  const shown = (part: Item) =>
    part.kind === 'user'
      ? [rows.user({ ...part, key, ...(item.origin && { origin: item.origin }) }, () => actions, caption ? note(ctx, caption, inline) : undefined)]
      : rows.item(part)
  return ctx.transcriptParts.prompt(entry, userParts({ role: 'user', content: promptContent(item.prompt) })).flatMap(shown)
}

export const outboxForThread = (ctx: ChatContext, thread: Thread): OutboxItem[] => {
  const box = ctx.get(outbox)
  if (!box) return []
  return box.list(thread.device).filter(item => item.session === thread.id)
}

export const sendingRows = (ctx: ChatContext, session: string, rows: Rows, sending: Sending[] = []): Row[] =>
  sending.filter(found => found.conversation === session).flatMap(found => rowsOf(ctx, session, sendingOf(found), rows))

export const pendingRows = (ctx: ChatContext, thread: Thread, rows: Rows, sending: Sending[] = []): Row[] => {
  const box = ctx.get(outbox)
  const seen = new Set([...thread.pending.map(item => item.id), ...sending.filter(item => item.conversation === thread.id).map(item => item.id)])
  const queued = box ? outboxForThread(ctx, thread).filter(item => !seen.has(item.id)) : []
  return [
    ...thread.pending.flatMap(pending => rowsOf(ctx, thread.id, shownOf(ctx, thread, pending), rows)),
    ...sendingRows(ctx, thread.id, rows, sending),
    ...queued.flatMap(item => rowsOf(ctx, thread.id, outboxOf(ctx, box!, item), rows)),
  ]
}
