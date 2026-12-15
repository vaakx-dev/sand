import type { InstallGrant, InstallProgress, InstallStep } from '@sand/devices-contract'
import { DeviceRow } from '@sand/device-screen/web'
import { Button } from '@sand/ui'
import { clockWords } from '../../shared/time'
import type { Ui } from '../../ui'

const steps: Partial<Record<InstallStep, [number, string]>> = {
  connected: [1, 'connected'],
  sand: [2, 'downloading sand'],
  plugins: [3, 'adding plugins'],
  pairing: [4, 'joining your PCs'],
  checking: [4, 'checking it works'],
  sharing: [5, 'sharing accounts'],
}

const stepCount = 5

const cancel = (ui: Ui, id: string) => () => void ui.toasts.attempt('Couldn’t cancel the install', () => ui.data.installs.cancel(id))

export function InstallRow({ ui, entry }: { ui: Ui; entry: InstallProgress }) {
  const [at, words] = steps[entry.step] ?? [stepCount, 'finishing']
  const failed = entry.step === 'failed'
  const detail = failed ? (
    <span className="text-danger-400">Couldn’t install: {entry.error ?? 'unknown error'}</span>
  ) : (
    <div className="flex flex-col gap-1">
      Installing (step {at} of {stepCount}) · {words}
      <progress max={stepCount} value={at} />
    </div>
  )
  return (
    <DeviceRow title={entry.name ?? 'New PC'} detail={detail}>
      <Button size="sm" variant="ghost" onClick={failed ? () => ui.data.installs.dismiss(entry.install) : cancel(ui, entry.install)}>
        {failed ? 'Dismiss' : 'Cancel'}
      </Button>
    </DeviceRow>
  )
}
export function WaitingRow({ ui, grant }: { ui: Ui; grant: InstallGrant }) {
  return (
    <DeviceRow title="Waiting for new PC…" detail={`Run the command on it · works until ${clockWords(grant.expires)}`}>
      <Button size="sm" variant="ghost" onClick={() => ui.open.command(grant.id)}>
        Show command
      </Button>
      <Button size="sm" variant="ghost" onClick={cancel(ui, grant.id)}>
        Cancel
      </Button>
    </DeviceRow>
  )
}
