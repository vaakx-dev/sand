import type { Kit, Tone } from '@sand/ui-kit/contract'
import type { Pull, PullState } from '../contract'

const tones: Record<PullState, Tone> = { open: 'success', merged: 'merged', draft: 'neutral', closed: 'neutral' }

const pullView = (kit: Kit, pull: Pull) => (
  <span key={pull.number} className="shrink-0" title={pull.title}>
    {kit.monoMeta(<span className={kit.toneText[tones[pull.state]]}>{`#${pull.number}`}</span>)}
  </span>
)

export const pullsView = (kit: Kit, pulls: Pull[]) =>
  pulls.length ? <span className="flex shrink-0 gap-2">{pulls.map(pull => pullView(kit, pull))}</span> : null
