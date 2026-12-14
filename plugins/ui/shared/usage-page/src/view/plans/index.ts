import { plural } from '@sand/util'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, list, show, sig, span, type Derive, type Sig } from '@vaakx-dev/vrui'
import type { Gauge } from '../../data/gauges'
import type { Plan } from '../../data/pool'
import { type Tone, toneOf } from '../../look'
import { usageSection } from '../section'
import { accountList } from './accounts'
import { whenText } from './pace'
import { framed, windowRow } from './row'

export interface PlansProps {
  plans: Derive<Plan[]>
  gauges: Derive<Gauge[]>
  checking: Sig<boolean>
  now: Sig<number>
}

const pooled = (plan: Plan) => plan.accounts.length > 1

const placesOf = (plan: Plan) => {
  const pcs = new Set(plan.accounts.map(account => account.pcName)).size
  return pcs > 1 ? `${plural(plan.accounts.length, 'account')} on ${pcs} PCs` : plural(plan.accounts.length, 'account')
}

const soleLine = ([only]: Plan['accounts']) => [only?.plan ?? 'Subscription', only?.pcName].filter(Boolean).join(' · ')

const resetText = ({ plan, resetAt }: Gauge, tone: Tone) => {
  if (!resetAt) return 'not started'
  if (tone === 'out') return `back ${whenText(resetAt)}`
  return pooled(plan) ? `next reset ${whenText(resetAt)}` : whenText(resetAt)
}

const planHead = (kit: Kit, plan: Sig<Plan>, open: Sig<boolean>) =>
  div(
    { class: 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1' },
    span(
      { class: 'flex items-center gap-2' },
      dynamicChild(() => plan.get().provider, provider => kit.modelLogo(provider, 16)),
      kit.rowName(() => plan.get().label),
    ),
    dynamicChild(
      () => pooled(plan.get()),
      many => (many ? kit.expandToggle(open, () => placesOf(plan.get())) : span({ class: 'ui-section-meta text-neutral-500' }, () => soleLine(plan.get().accounts))),
    ),
  )

const gaugeRow = (gauge: Gauge) => {
  const tone = toneOf(gauge.state, gauge.forecast?.outAt)
  return windowRow({ label: gauge.window.label, state: gauge.state, tone, when: resetText(gauge, tone) })
}

const emptyNotice = (text: string) => framed(span({ class: 'px-3 py-2 text-sm text-neutral-500' }, text))

const emptyPlanText = (plan: Plan, checking: boolean) => {
  if (!plan.reportsLimits) return `${plan.label} doesn’t report its usage limits, so sand can’t show them.`
  return checking ? 'Checking usage limits…' : 'Usage limits temporarily unavailable.'
}

const limitRows = (plan: Plan, gauges: Gauge[], checking: boolean) =>
  gauges.length ? framed(gauges.map(gauge => gaugeRow(gauge))) : emptyNotice(emptyPlanText(plan, checking))

const planBlock = (kit: Kit, plan: Sig<Plan>, { gauges, checking, now }: PlansProps) => {
  const open = sig(false)
  const rows = derive(() => gauges.get().filter(gauge => gauge.plan.kind === plan.get().kind))
  const state = derive(() => ({ shown: rows.get(), waiting: checking.get() }))
  return div(
    { class: 'flex flex-col gap-2' },
    planHead(kit, plan, open),
    dynamicChild(state, ({ shown, waiting }) => limitRows(plan.get(), shown, waiting)),
    show(open, () => dynamicChild(derive(() => ({ shown: plan.get(), at: now.get() })), ({ shown, at }) => accountList(kit, shown, at))),
  )
}

export const plansSection = (kit: Kit, props: PlansProps) => {
  const { plans } = props
  return usageSection(
    'Plans',
    null,
    show(() => !plans.get().length, () => kit.emptyState({ text: 'No plans signed in.' })),
    list(plans, plan => plan.kind, plan => planBlock(kit, plan, props), div({ class: 'flex flex-col gap-5' })),
  )
}
