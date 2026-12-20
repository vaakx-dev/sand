import { coarseDuration, leftOf, percent } from '@sand/util'
import type { LimitWindow } from './models'

const RESET_EPSILON = 60_000

export const sameReset = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : Math.abs(a - b) <= RESET_EPSILON

export const windowText = (window: LimitWindow) =>
  [`${percent(leftOf(window))} left`, window.resetsAt && `resets in ${coarseDuration(window.resetsAt - Date.now())}`].filter(Boolean).join(' · ')
