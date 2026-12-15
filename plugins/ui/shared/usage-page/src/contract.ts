import type { ReactNode } from 'react'
import type { Lazy } from '@sand/reactive'
import { type Dispose, service } from 'drydock'

export type UsageBody = () => ReactNode

export interface UsageView {
  id: string
  label: string
  order: number
  body: Lazy<UsageBody>
}

export interface UsageViews {
  add(view: UsageView): Dispose
}

export const usageViews = service<UsageViews>('usageViews')

export { modelShades, type Shade } from './look'

export { swatch } from './integrations/swatch'
export * from './performance/contract'
