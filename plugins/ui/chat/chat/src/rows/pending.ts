import { toastsOf } from '@sand/toasts/contract'
import type { PendingItem } from '@sand/turns-contract/contract'
import type { Sending } from '@sand/composer/contract'
import type { Thread } from '@sand/web-client/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { type Entry, promptContent, userParts } from '@sand/chats/contract'
import { div } from '@vaakx-dev/vrui'
import type { Item, Row, Rows } from '@sand/transcript/contract'
import type { ChatContext } from '../context'

type Look = 'steer' | 'waiting' | 'held'

interface Shown {
  item: Pick<PendingItem, 'id' | 'prompt' | 'at'> & Partial<Pick<PendingItem, 'origin'>>
  caption?: string | (() => string)
  look?: string
  actions: MenuAction[]
  resume?: MenuAction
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

const note = (ctx: ChatContext, caption: string | (() => string), resume: MenuAction | undefined) => () => {
  const { linkButton, metaLine } = ctx.kit
  return div(
    { class: 'flex min-w-0 items-center gap-3 px-1' },
    metaLine(caption),
    resume && linkButton({ class: 'text-xs', onClick: () => void resume.run() }, resume.label),
  )
}

const shownOf = (ctx: ChatContext, thread: Thread, pending: PendingItem): Shown => {
  const look = lookOf(pending)
  const resume = look === 'held' ? resumeAction(ctx, thread, pending) : undefined
  return { item: pending, caption: captions[look], resume, actions: [...(resume ? [resume] : []), removeAction(ctx, thread, pending)] }
}

const sendingOf = (sending: Sending): Shown => ({
  item: sending,
  caption: sending.caption,
  look: sending.failed ? 'failed' : 'sending',
  actions: sending.actions,
  resume: sending.actions.find(action => action.id === 'retry'),
})

const rowsOf = (ctx: ChatContext, session: string, { item, caption, look, actions, resume }: Shown, rows: Rows): Row[] => {
  const entry: Entry = { id: item.id, session, parent: null, at: item.at, type: 'message', data: null, seq: 0 }
  const key = [item.id, look ?? caption, ...actions.map(action => action.label)].filter(Boolean).join(':')
  const shown = (part: Item) =>
    part.kind === 'user'
      ? [rows.user({ ...part, key, ...(item.origin && { origin: item.origin }) }, () => actions, caption ? note(ctx, caption, resume) : undefined)]
      : rows.item(part)
  return ctx.transcriptParts.prompt(entry, userParts({ role: 'user', content: promptContent(item.prompt) })).flatMap(shown)
}

export const sendingRows = (ctx: ChatContext, session: string, rows: Rows, sending: Sending[] = []): Row[] =>
  sending.filter(found => found.conversation === session).flatMap(found => rowsOf(ctx, session, sendingOf(found), rows))

export const pendingRows = (ctx: ChatContext, thread: Thread, rows: Rows, sending?: Sending[]): Row[] => [
  ...thread.pending.flatMap(pending => rowsOf(ctx, thread.id, shownOf(ctx, thread, pending), rows)),
  ...sendingRows(ctx, thread.id, rows, sending),
]
