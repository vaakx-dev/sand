import { slot, reactView, Watch, Rows } from '@sand/web-client/web/contract'
import type { Kit, StepState } from '@sand/ui-kit/contract'
import type { Sig } from '@sand/reactive'
import { type ActionKind, actionButton, fleetAction, runActionKind } from '../actions'
import type { Fleet, RunRow } from '../fleet/model'
import type { RunStatus } from '../fleet/run'
import { runText } from '../fleet/text'

const stepState = (status: RunStatus): StepState => {
  if (status.kind === 'done') return 'done'
  if (status.kind === 'failed') return 'failed'
  if (status.kind === 'working' && status.phase === 'waiting') return 'waiting'
  return 'running'
}

const runDetail = (row: Sig<RunRow>) =>
  reactView(
    <Watch source={row}>
      {({ status }) => <span className={status.kind === 'failed' ? 'wrap-anywhere text-danger-400' : 'wrap-anywhere'}>{runText(status)}</span>}
    </Watch>,
  )

const runRow = (kit: Kit, row: Sig<RunRow>, fleet: Fleet) => {
  const { settingsRow, stepMark } = kit
  return settingsRow(
    {
      lead: reactView(<Watch source={row.map(current => stepState(current.status))}>{stepMark}</Watch>),
      title: () => row.get().pc?.name ?? 'PC',
      detail: runDetail(row),
    },
    reactView(
      <Watch<ActionKind | undefined> source={row.map(current => runActionKind(current.status))}>
        {kind => (kind ? actionButton(kit, fleetAction(fleet, row.get().key, kind)) : null)}
      </Watch>,
    ),
  )
}

export const progressBody = (kit: Kit, fleet: Fleet, close: () => void) => {
  const { primaryAction, secondaryAction, settingsSection, sheetBody, sheetFoot } = kit
  const done = () => {
    fleet.finish()
    close()
  }
  return reactView(
    <div className="flex min-h-0 flex-1 flex-col">
      {slot(
        sheetBody(
          {},
          settingsSection(
            {},
            reactView(
              <Rows items={fleet.runRows} identify={row => row.key}>
                {row => runRow(kit, row, fleet)}
              </Rows>,
            ),
          ),
        ),
      )}
      {slot(
        sheetFoot(
          reactView(
            <Watch source={fleet.runFinished}>
              {finished => (finished ? primaryAction({ onClick: done }, 'Done') : secondaryAction({ onClick: close }, 'Hide'))}
            </Watch>,
          ),
        ),
      )}
    </div>,
  )
}
