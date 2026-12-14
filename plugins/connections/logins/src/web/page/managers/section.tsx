import { settingMark } from '@sand/settings/contract'
import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import { useState } from 'react'
import { externalSources, type External, type SourceStatus } from '../../../contract'
import { useTask } from '../../task'
import type { LoginsModel } from '../model'
import { EditForm, Field } from '../parts'
import { managers, type Manager } from './catalog'

type Status = SourceStatus['status']

const missing: SourceStatus = { status: 'missing' }

const checkable: Status[] = ['missing', 'signed-out', 'failed']

const withAccount = (label: string, account?: string) => (account ? `${label} · ${account}` : label)

const removable = (status: SourceStatus) => (status.status === 'ready' || status.status === 'failed') && status.saved

const statusText = ({ command, install, signedOut, ready, app }: Manager, status: SourceStatus) => {
  switch (status.status) {
    case 'missing':
      return `${command} CLI not found. Install it from ${install}.`
    case 'signed-out':
      return signedOut
    case 'locked':
      return withAccount('Locked', status.account)
    case 'ready':
      return withAccount(!status.saved && app ? app : ready, status.account)
    case 'failed':
      return status.message
  }
}

function ManagerRow({ model, source }: { model: LoginsModel; source: External }) {
  const manager = managers[source]
  const { connect } = manager
  const status = useSignal(model.state)?.sources[source] ?? missing
  const connectable = connect.statuses.includes(status.status)
  const [opened, setOpened] = useState(false)
  const close = () => setOpened(false)
  const { busy, failure, run } = useTask()
  return (
    <>
      <DeviceRow
        title={manager.name}
        detail={<span className={status.status === 'failed' ? 'text-danger-400' : undefined}>{statusText(manager, status)}</span>}
      >
        {checkable.includes(status.status) && (
          <Button size="sm" disabled={busy} onClick={() => void run(model.load)}>
            Check again
          </Button>
        )}
        {removable(status) && (
          <Button size="sm" disabled={busy} onClick={() => void run(() => model.disconnect(source))}>
            {manager.disconnect}
          </Button>
        )}
        {!opened && connectable && (
          <Button size="sm" onClick={() => setOpened(true)}>
            {connect.open}
          </Button>
        )}
      </DeviceRow>
      {opened && connectable && (
        <EditForm save={connect.save} done={close} cancel={close} ready={v => !!v.secret} submit={v => model.connect(source, v.secret!)}>
          <p className="text-xs text-neutral-400">{connect.note}</p>
          <Field label={connect.label} name="secret" type="password" autoComplete={connect.autocomplete} autoFocus />
        </EditForm>
      )}
      {failure && (
        <p role="alert" className="text-danger-400">
          {failure}
        </p>
      )}
    </>
  )
}
export const ManagersSection = ({ model }: { model: LoginsModel }) => (
  <DeviceSection title="Password managers" {...settingMark('managers')}>
    {externalSources.map(source => (
      <ManagerRow key={source} model={model} source={source} />
    ))}
  </DeviceSection>
)
