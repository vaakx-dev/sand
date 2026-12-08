import { percent } from '@sand/util'
import type { PoolState } from '@sand/usage/contract'
import { div, span, type Child } from '@vaakx-dev/vrui'
import { TONE_DOT, TONE_FILL, TONE_TEXT, type Tone } from '../../look'

export interface BarProps {
  label: string
  state: PoolState
  tone: Tone
  when: string
}

const paceTick = (pace?: number) =>
  pace === undefined || pace >= 1
    ? null
    : span({ class: 'pointer-events-none absolute top-1/2 h-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-neutral-100', title: 'Even pace', style: { left: `${pace * 100}%`, width: '2px' } })

const leftText = (state: PoolState, tone: Tone) => (tone === 'out' ? 'Out' : `${percent(state.left)} left`)

export const limitBar = ({ label, state, tone, when }: BarProps, ...below: Child[]) =>
  div(
    { class: 'flex min-w-0 flex-1 flex-col gap-1.5' },
    div(
      { class: 'ui-metric flex items-center gap-1.5 text-xs whitespace-nowrap' },
      TONE_DOT[tone] ? span({ class: ['ui-status-dot shrink-0', TONE_DOT[tone]] }) : null,
      span({ class: ['font-medium', TONE_TEXT[tone]] }, leftText(state, tone)),
      span({ class: 'ml-auto truncate pl-2 text-neutral-400' }, when),
    ),
    div(
      { class: 'relative flex items-center' },
      div(
        {
          class: 'h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-800',
          role: 'meter',
          'aria-label': label,
          'aria-valuenow': Math.round(state.left * 100),
          'aria-valuemin': 0,
          'aria-valuemax': 100,
        },
        div({ class: ['h-full rounded-full', TONE_FILL[tone]], style: { width: `${(tone === 'out' ? 1 : state.left) * 100}%` } }),
      ),
      paceTick(state.pace),
    ),
    ...below,
  )
