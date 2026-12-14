import { Watch, reactView } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'
import type { Sig } from '@sand/reactive'
import type { Fleet, PcView } from './fleet/model'
import { canUpdate } from './fleet/status'
import { statusText, statusTone } from './fleet/text'

const runningNote = (pc: PcView) => {
  const running = pc.state?.running ?? 0
  return canUpdate(pc.status) && running ? `${plural(running, 'thread')} running` : ''
}

export const pcStatusLine = ({ dot, statusLine }: Kit, row: Sig<PcView>, fleet: Fleet, prefix: () => string = () => '') =>
  statusLine({
    mark: reactView(<Watch source={row.map(pc => statusTone(pc.status))}>{dot}</Watch>),
    text: () => [prefix(), statusText(row.get().status, fleet.target.get()), runningNote(row.get())].filter(Boolean).join(' · '),
    title: () => statusText(row.get().status, fleet.target.get()),
  })
