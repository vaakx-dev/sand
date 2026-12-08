import type { Kit } from '@sand/ui-kit/contract'
import type { PoolState } from '@sand/usage/contract'
import { span } from '@vaakx-dev/vrui'

export type Tone = 'even' | 'ahead' | 'out'

export interface Shade {
  color: string
  opacity: number
}

interface Shaded {
  provider: string
}

const PACE_MARGIN = 0.05
const OPACITIES = [1, 0.6, 0.35, 0.2]

export const TONE_TEXT: Record<Tone, string> = {
  even: 'text-neutral-100',
  ahead: 'text-neutral-100',
  out: 'text-neutral-400',
}

export const TONE_FILL: Record<Tone, string> = {
  even: 'bg-accent-500',
  ahead: 'bg-accent-500',
  out: 'bg-neutral-600',
}

export const TONE_DOT: Record<Tone, string> = {
  even: '',
  ahead: 'bg-accent-500',
  out: 'bg-neutral-600',
}

const aheadOfPace = ({ left, pace }: PoolState) => pace !== undefined && 1 - pace > PACE_MARGIN && pace - left > PACE_MARGIN

export const toneOf = (state: PoolState, outAt?: number): Tone => {
  if (state.left <= 0) return 'out'
  return outAt !== undefined || aheadOfPace(state) ? 'ahead' : 'even'
}

export const modelShades = <T extends Shaded>(kit: Kit, ranked: T[]) => {
  const providers = [...new Set(ranked.map(model => model.provider))]
  const ranks = new Map<string, number>()
  const shades = new Map<T, Shade>()
  for (const model of ranked) {
    const rank = ranks.get(model.provider) ?? 0
    ranks.set(model.provider, rank + 1)
    shades.set(model, { color: kit.providerColor(model.provider, providers.indexOf(model.provider)), opacity: OPACITIES[Math.min(rank, OPACITIES.length - 1)] ?? 1 })
  }
  return (model: T): Shade => shades.get(model) ?? { color: kit.providerColor(model.provider), opacity: 1 }
}

export const swatch = ({ color, opacity }: Shade) => span({ class: 'h-2 w-2 shrink-0 rounded-sm', style: { backgroundColor: color, opacity } })
