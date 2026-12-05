import { pushTargetSchema } from '@sand/devices-contract'
import type { ConversationRef } from '@sand/engine/contract'
import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { service } from 'drydock'

export const momentKinds = ['needs', 'finished', 'failed', 'routine', 'paused'] as const

export type MomentKind = (typeof momentKinds)[number]

export const moments: Record<MomentKind, { label: string }> = {
  needs: { label: 'Needs you' },
  finished: { label: 'Finished' },
  failed: { label: 'Failed' },
  routine: { label: 'Routine' },
  paused: { label: 'Paused' },
}

export interface Moment {
  kind: MomentKind
  title: string
  text: string
  leadNote?: string
}

export interface Push extends Omit<Moment, 'leadNote'> {
  thread?: string
  bot?: string
  project?: string
}

export interface Notice {
  title: string
  body: string
  tag: string
  pc: string
  thread?: string
  bot?: string
  project?: string
}

export interface Routed {
  source: ConversationRef
  moment: Moment
}

export interface Notify {
  routeAttention(source: ConversationRef | undefined, moment: Moment): Promise<void>
}

export const notify = service<Notify>('notify')

export const momentKindSchema = schema(z => z.enum(momentKinds))

const pushSchema = schema(z => z.object({
  kind: momentKindSchema(z),
  thread: z.string().min(1).optional(),
  bot: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  title: z.string(),
  text: z.string(),
}))

export const noticeSchema = schema(z => z.object({
  title: z.string(),
  body: z.string(),
  tag: z.string().min(1),
  pc: z.string().min(1),
  thread: z.string().min(1).optional(),
  bot: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
}))

export const notifySend = request('notify.send', { input: pushSchema, output: type<void>(), callers: 'runtime' })
export const notifyDeliver = request('notify.deliver', { input: noticeSchema, output: type<void>(), callers: 'pc' })
export const notifySubscribe = request('notify.subscribe', { input: pushTargetSchema, output: type<void>() })
export const notifyListen = request('notify.listen', { input: z => z.object({}), output: type<{ token: string }>() })
export const notifyUnsubscribe = request('notify.unsubscribe', { input: z => z.object({}), output: type<void>() })
export const notifyMoment = request('notify.moment', { input: z => z.object({ kind: momentKindSchema(z), on: z.boolean() }), output: type<void>() })

export const notifyNotice = wireEvent<Notice>('notify.notice')
export const notifyMomentsOff = wireEvent<MomentKind[]>('notify.moments')
export const notifyRoute = wireEvent<Routed>('notify.route')

export const inboxPath = '/notify/inbox'

export const helloPushKey = helloField<string>('pushKey')
export const helloMomentsOff = helloField<MomentKind[]>('momentsOff')
