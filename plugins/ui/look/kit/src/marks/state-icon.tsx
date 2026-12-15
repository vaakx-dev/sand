import type { Status } from '@sand/ui-shell/contract'
import { read } from '@sand/reactive'
import { classes, live, type Value } from '../live'
import { icon, type IconName } from '../icons/lucide'
import { spinner } from './marks'
import { toneText, type Tone } from './tones'

type WorkState = 'running' | 'waiting' | 'ready' | 'merged' | 'done' | 'failed' | 'idle'

const glyphs: Record<Exclude<WorkState, 'running'>, IconName> = {
  waiting: 'working',
  ready: 'circle-dot',
  merged: 'merge',
  done: 'circle-check',
  failed: 'circle-x',
  idle: 'circle',
}

const statusStates: Record<Status, WorkState> = {
  waiting: 'waiting',
  team: 'idle',
  ready: 'ready',
  merging: 'running',
  running: 'running',
  merged: 'done',
  done: 'done',
  failed: 'failed',
  stopped: 'idle',
}

const urgent = new Set<Status>(['waiting', 'ready', 'merging'])

const labels: Record<WorkState, string> = {
  running: 'Running',
  waiting: 'Waiting',
  ready: 'Ready',
  merged: 'Merged',
  done: 'Done',
  failed: 'Failed',
  idle: 'Idle',
}

const workTones: Record<WorkState, Tone> = {
  running: 'run',
  waiting: 'warning',
  ready: 'success',
  merged: 'merged',
  done: 'neutral',
  failed: 'danger',
  idle: 'neutral',
}

const stateColor = (state: WorkState, attention: Value<boolean>) => () =>
  workTones[state] === 'neutral' && read(attention) ? 'text-neutral-100' : toneText[workTones[state]]

export const stateIcon = (state: WorkState, size: 'sm' | 'md' = 'sm', attention: Value<boolean> = false) =>
  live(() => (
    <span role="img" aria-label={labels[state]} className={classes('inline-flex shrink-0', stateColor(state, attention))}>
      {state === 'running' ? spinner(size) : icon(glyphs[state], size)}
    </span>
  ))

export const statusIcon = (status: Status) => stateIcon(statusStates[status], 'sm', urgent.has(status))
