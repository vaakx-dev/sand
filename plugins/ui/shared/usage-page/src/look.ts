import type { Kit } from '@sand/ui-kit/contract'
import type { PoolState } from '@sand/usage/contract'
import { colorVar, span } from '@vaakx-dev/vrui'

export type Tone = 'even' | 'ahead' | 'out'

export interface Shade {
  color: string
  opacity: number
}

interface Shaded {
  provider: string
}

const PACE_MARGIN = 0.05
const OPACITIES = [1, 0.72, 0.48, 0.3, 0.18]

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

export const modelShades = <T extends Shaded>(_kit: Kit, ranked: T[]) => {
  const color = colorVar('neutral', 100)
  const shades = new Map<T, Shade>()
  ranked.forEach((model, index) => {
    shades.set(model, { color, opacity: OPACITIES[Math.min(index, OPACITIES.length - 1)] ?? 0.18 })
  })
  return (model: T): Shade => shades.get(model) ?? { color, opacity: 1 }
}

export const swatch = ({ color, opacity }: Shade) => span({ class: 'h-2 w-2 shrink-0 rounded-sm', style: { backgroundColor: color, opacity } })
