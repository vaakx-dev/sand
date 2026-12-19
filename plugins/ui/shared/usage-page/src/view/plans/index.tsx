import { plural } from '@sand/util'
import { useSignal } from '@sand/reactive'
import { useState, Fragment } from 'react'
import type { Props } from '../page'
import type { Gauge } from '../../data/gauges'
import type { Plan } from '../../data/pool'
import { type Tone, toneOf } from '../../look'
import { usageSection, usageTile, RowName } from '../section'
import { accountList } from './accounts'
import { whenText } from './pace'
import { framed, windowRow } from './row'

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

const gaugeRow = (gauge: Gauge) => {
  const tone = toneOf(gauge.state, gauge.forecast?.outAt)
  return windowRow({ label: gauge.window.label, state: gauge.state, tone, when: resetText(gauge, tone) })
}

const emptyPlanText = (plan: Plan, checking: boolean) => {
  if (!plan.reportsLimits) return `${plan.label} doesn’t report its usage limits, so sand can’t show them.`
  return checking ? 'Checking usage limits…' : 'Usage limits temporarily unavailable.'
}

const PlansSkeleton = () =>
  usageTile(
    'gap-2 p-3',
    <div className="h-4 w-28 animate-pulse rounded-sm bg-neutral-800/70" />,
    <div className="h-2.5 w-full animate-pulse rounded-sm bg-neutral-900" />,
    <div className="h-2.5 w-5/6 animate-pulse rounded-sm bg-neutral-900" />,
  )

function PlanBlock({ kit, model, plan }: { plan: Plan } & Props) {
  const [open, setOpen] = useState(false)
  const gauges = useSignal(model.gauges).filter(g => g.plan.kind === plan.kind)
  const checking = useSignal(model.checking)
  const now = useSignal(model.now)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1">
        <span className="flex items-center gap-2">
          {kit.modelLogo(plan.provider, 16)}
          <RowName>{plan.label}</RowName>
        </span>
        {pooled(plan) ? (
          kit.quietButton(
            { size: 'sm', surface: 'group', 'aria-expanded': String(open), onClick: () => setOpen(!open) },
            placesOf(plan),
            kit.chevron(() => open),
          )
        ) : (
          <span className="ui-section-meta text-neutral-500">{soleLine(plan.accounts)}</span>
        )}
      </div>
      {framed(
        gauges.length ? (
          gauges.map(gauge => <Fragment key={gauge.key}>{gaugeRow(gauge)}</Fragment>)
        ) : (
          <span className="px-3 py-2 text-sm text-neutral-500">{emptyPlanText(plan, checking)}</span>
        ),
      )}
      {open && accountList(plan, now)}
    </div>
  )
}

export function PlansSection({ kit, model }: Props) {
  const plans = useSignal(model.plans)
  const historyBusy = useSignal(model.historyBusy)
  return usageSection(
    'Plans',
    null,
    !plans.length && (historyBusy ? <PlansSkeleton /> : kit.emptyState({ text: 'No plans signed in.' })),
    !!plans.length && (
      <div className="flex flex-col gap-5">
        {plans.map(plan => (
          <PlanBlock key={plan.kind} kit={kit} model={model} plan={plan} />
        ))}
      </div>
    ),
  )
}
