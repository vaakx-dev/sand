import { percent } from '@sand/util'
import { Meta } from '../section'
import { poolState } from '@sand/usage/contract'

import type { Plan, PlanWindow, PoolAccount } from '../../data/pool'
import { TONE_FILL, TONE_TEXT, toneOf } from '../../look'
import { whenText } from './pace'
import { framed } from './row'

const columns = (plan: Plan) => ({ gridTemplateColumns: `repeat(${plan.windows.length}, minmax(0, 1fr))` })

const detailOf = (account: PoolAccount) => [account.pcName, account.plan].filter(Boolean).join(' · ')

const cell = (account: PoolAccount, { id, label }: PlanWindow, now: number) => {
  const window = account.windows.find(found => found.id === id)
  if (!window)
    return (
      <span key={id} className="text-xs text-neutral-500">
        {'—'}
      </span>
    )
  const state = poolState([window], now)
  const tone = toneOf(state)
  const reset = window.resetsAt && window.resetsAt > now ? whenText(window.resetsAt) : 'not started'
  return (
    <div key={id} className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-neutral-400 sm:hidden">{label}</span>
      <div className="h-1 overflow-hidden rounded-full bg-neutral-800">
        <div className={['h-full rounded-full', TONE_FILL[tone]].join(' ')} style={{ width: `${(tone === 'out' ? 1 : state.left) * 100}%` }} />
      </div>
      <span className="ui-metric truncate text-xs text-neutral-500">
        <span className={TONE_TEXT[tone]}>{tone === 'out' ? 'Out' : percent(state.left)}</span>
        {` · ${reset}`}
      </span>
    </div>
  )
}

const accountRow = (plan: Plan, account: PoolAccount, now: number) => (
  <div key={account.key} className="ui-row flex flex-col gap-2 px-2 py-2 sm:flex-row sm:items-center sm:gap-3">
    <div className="flex min-w-0 flex-col sm:w-40 sm:shrink-0">
      <span className="truncate text-sm text-neutral-200">{account.label}</span>
      <span className="truncate text-xs text-neutral-500">{detailOf(account)}</span>
    </div>
    <div className="flex min-w-0 flex-1 flex-col gap-3 sm:grid" style={columns(plan)}>
      {plan.windows.map(window => cell(account, window, now))}
    </div>
  </div>
)

const header = (plan: Plan) => (
  <div className="hidden gap-3 px-2 py-1.5 sm:flex">
    <span className="hidden w-40 shrink-0 sm:block" />
    <div className="grid min-w-0 flex-1 gap-3" style={columns(plan)}>
      {plan.windows.map(window => (
        <Meta key={window.id}>{window.label}</Meta>
      ))}
    </div>
  </div>
)

const byPlace = (first: PoolAccount, second: PoolAccount) => first.pcName.localeCompare(second.pcName) || first.label.localeCompare(second.label)

export const accountList = (plan: Plan, now: number) =>
  framed(
    header(plan),
    plan.accounts.toSorted(byPlace).map(account => accountRow(plan, account, now)),
  )
