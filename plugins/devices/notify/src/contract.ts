import { isTopLevel, topLevelRoleSchema, type AgentRole, type TopLevelAgentRole } from '@sand/agents/contract'
import { pushTargetSchema } from '@sand/devices-contract'
import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { service } from 'drydock'

type MomentKind = (typeof momentKinds)[number]
type EscalationReason = (typeof escalationReasons)[number]

interface TopLevelAgentRef {
  agentId: string
  role: TopLevelAgentRole
}

interface NeedsYouItem extends TopLevelAgentRef {
  id: string
  reason: EscalationReason
  title: string
  text: string
  at: number
  pc?: string
  call?: string
  fromChildId?: string
}

interface EscalationInput extends TopLevelAgentRef {
  reason: EscalationReason
  title: string
  text: string
  call?: string
  fromChildId?: string
}

interface Moment {
  kind: MomentKind
  title: string
  text: string
  leadNote?: string
}

interface Push extends Omit<Moment, 'leadNote'> {
  agentId?: string
  role?: TopLevelAgentRole
}

interface Notice {
  title: string
  body: string
  tag: string
  pc: string
  agentId?: string
  role?: TopLevelAgentRole
}

interface Routed extends TopLevelAgentRef {
  moment: Moment
}

interface Notify {
  routeAttention(source: TopLevelAgentRef | undefined, moment: Moment): Promise<void>
  escalate?(input: EscalationInput): Promise<NeedsYouItem | undefined>
}

const momentKinds = ['needs', 'finished', 'failed', 'routine', 'paused'] as const
const escalationReasons = ['secret', 'question', 'permission', 'escalation'] as const

const moments: Record<MomentKind, { label: string }> = {
  needs: { label: 'Needs you' },
  finished: { label: 'Finished' },
  failed: { label: 'Failed' },
  routine: { label: 'Routine' },
  paused: { label: 'Paused' },
}

const notify = service<Notify>('notify')
const momentKindSchema = schema(z => z.enum(momentKinds))
const escalationReasonSchema = schema(z => z.enum(escalationReasons))

const needsYouItemSchema = schema(z =>
  z.object({
    id: z.string().min(1),
    agentId: z.string().min(1),
    role: topLevelRoleSchema(z),
    reason: escalationReasonSchema(z),
    title: z.string(),
    text: z.string(),
    at: z.number().int().nonnegative(),
    pc: z.string().min(1).optional(),
    call: z.string().min(1).optional(),
    fromChildId: z.string().min(1).optional(),
  }),
)

const pushSchema = schema(z =>
  z.object({
    kind: momentKindSchema(z),
    agentId: z.string().min(1).optional(),
    role: topLevelRoleSchema(z).optional(),
    title: z.string(),
    text: z.string(),
  }),
)

const noticeSchema = schema(z =>
  z.object({
    title: z.string(),
    body: z.string(),
    tag: z.string().min(1),
    pc: z.string().min(1),
    agentId: z.string().min(1).optional(),
    role: topLevelRoleSchema(z).optional(),
  }),
)

const escalationInputSchema = schema(z =>
  z.object({
    agentId: z.string().min(1),
    role: topLevelRoleSchema(z),
    reason: escalationReasonSchema(z),
    title: z.string(),
    text: z.string(),
    call: z.string().min(1).optional(),
    fromChildId: z.string().min(1).optional(),
  }),
)

const needsYouAdd = request('needsYou.add', {
  input: escalationInputSchema,
  output: type<NeedsYouItem>(),
  callers: 'runtime',
})

const needsYouList = request('needsYou.list', {
  input: z => z.object({}),
  output: type<NeedsYouItem[]>(),
  callers: 'any',
})

const needsYouDismiss = request('needsYou.dismiss', {
  input: z => z.object({ id: z.string().min(1) }),
  output: type<boolean>(),
  callers: 'any',
})

const notifySend = request('notify.send', { input: pushSchema, output: type<void>(), callers: 'runtime' })
const notifyDeliver = request('notify.deliver', { input: noticeSchema, output: type<void>(), callers: 'pc' })
const notifySubscribe = request('notify.subscribe', { input: pushTargetSchema, output: type<void>() })
const notifyListen = request('notify.listen', { input: z => z.object({}), output: type<{ token: string }>() })
const notifyUnsubscribe = request('notify.unsubscribe', { input: z => z.object({}), output: type<void>() })
const notifyMoment = request('notify.moment', { input: z => z.object({ kind: momentKindSchema(z), on: z.boolean() }), output: type<void>() })

const needsYouChangeWire = wireEvent<NeedsYouItem[]>('needsYou.change')
const notifyNotice = wireEvent<Notice>('notify.notice')
const notifyMomentsOff = wireEvent<MomentKind[]>('notify.moments')
const notifyRoute = wireEvent<Routed>('notify.route')

const inboxPath = '/notify/inbox'

const helloNeedsYou = helloField<NeedsYouItem[]>('needsYou')
const helloPushKey = helloField<string>('pushKey')
const helloMomentsOff = helloField<MomentKind[]>('momentsOff')

function isUserVisibleEscalation(role: AgentRole): role is TopLevelAgentRole {
  return isTopLevel(role)
}

export {
  escalationInputSchema,
  escalationReasonSchema,
  escalationReasons,
  helloMomentsOff,
  helloNeedsYou,
  helloPushKey,
  inboxPath,
  isUserVisibleEscalation,
  momentKindSchema,
  momentKinds,
  moments,
  needsYouAdd,
  needsYouChangeWire,
  needsYouDismiss,
  needsYouItemSchema,
  needsYouList,
  noticeSchema,
  notify,
  notifyDeliver,
  notifyListen,
  notifyMoment,
  notifyMomentsOff,
  notifyNotice,
  notifyRoute,
  notifySend,
  notifySubscribe,
  notifyUnsubscribe,
  type EscalationInput,
  type EscalationReason,
  type Moment,
  type MomentKind,
  type NeedsYouItem,
  type Notice,
  type Notify,
  type Push,
  type Routed,
  type TopLevelAgentRef,
}
