import type { LimitWindow } from '@sand/accounts/contract'
import type { History } from './history'
import { budgetOf, type Drawn, type Forecast, paceAt, projectPool, usedNow } from './project'

export interface Member {
  account: string
  window: LimitWindow
}

export interface PoolState {
  left: number
  pace?: number
}

export const poolForecast = (members: Member[], history: History, now: number): Forecast | undefined => {
  const drawn = members.flatMap(({ account, window }): Drawn[] => {
    const budget = budgetOf(window, now)
    return budget ? [{ ...budget, profile: history.profiles?.find(item => item.account === account && item.id === window.id) }] : []
  })
  return drawn.length ? projectPool(drawn, now) : undefined
}

export const forecastsOf = (account: string, windows: LimitWindow[], history: History, now: number) =>
  new Map<string, Forecast | undefined>(windows.map(window => [window.id, poolForecast([{ account, window }], history, now)]))

export const poolState = (windows: LimitWindow[], now: number): PoolState => {
  const budgets = windows.flatMap(window => budgetOf(window, now) ?? [])
  const left = 1 - windows.reduce((sum, window) => sum + usedNow(window, now), 0) / Math.max(1, windows.length)
  return { left, ...(budgets.length === windows.length && budgets.length && { pace: paceAt(budgets, now) }) }
}
