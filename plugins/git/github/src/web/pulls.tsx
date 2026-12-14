import { reactView, slot } from '@sand/web-client/web/contract'
import type { Kit, Tone } from '@sand/ui-kit/contract'
import type { Pull, PullState } from '../contract'

const tones: Record<PullState, Tone> = { open: 'success', merged: 'merged', draft: 'neutral', closed: 'neutral' }

const pullView = (kit: Kit, pull: Pull) =>
  reactView(
    <span className="shrink-0" title={pull.title}>
      {slot(kit.monoMeta(reactView(<span className={kit.toneText[tones[pull.state]]}>{`#${pull.number}`}</span>)))}
    </span>,
  )

export const pullsView = (kit: Kit, pulls: Pull[]) =>
  pulls.length ? reactView(<span className="flex shrink-0 gap-2">{slot(pulls.map(pull => pullView(kit, pull)))}</span>) : null
