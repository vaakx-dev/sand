import { DeviceRow } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Button, Input, Switch } from '@sand/ui'
import { useState } from 'react'
import type { Field, KindInfo } from '../contract'
import type { ConnectionsModel } from './model'

interface PanelProps {
  model: ConnectionsModel
  kind: KindInfo
}

function Entry({ field }: { field: Field }) {
  return (
    <label className="flex flex-col gap-1">
      {field.label}
      <Input name={field.key} type={field.secret ? 'password' : 'text'} defaultValue={field.value ?? ''} placeholder={field.placeholder ?? ''} />
    </label>
  )
}

export function ConnectPanel({ model, kind }: PanelProps) {
  const [editing, setEditing] = useState(!kind.client)
  const [client, setClient] = useState('')
  const [readOnly, setReadOnly] = useState(false)
  const flow = useSignal(model.flow)
  const busy = useSignal(model.busy)
  const error = useSignal(model.error)
  const problem = error && (
    <p role="alert" className="text-danger-400">
      {error}
    </p>
  )
  const stack = 'flex max-w-md flex-col gap-3'
  const actions = 'flex flex-wrap items-center gap-3'
  const cancel = (
    <Button size="sm" type="button" onClick={() => model.choose(undefined)}>
      Cancel
    </Button>
  )
  const { setup } = kind
  if (setup && !editing)
    return (
      <div className={stack}>
        {kind.readOnly && (
          <DeviceRow title="Read only" detail="Plugins can look but not change anything" toggle>
            <Switch label="Read only" checked={readOnly} onCheckedChange={setReadOnly} />
          </DeviceRow>
        )}
        <div className={actions}>
          {flow ? (
            <>
              <span role="status">Finish signing in on the page that opened</span>
              <a href={flow.url} target="_blank" rel="noreferrer">
                Open it again
              </a>
              <Button size="sm" onClick={model.cancel}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void model.connect(kind.id, readOnly)}>
                Connect {kind.label}
              </Button>
              {cancel}
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                Change client
              </Button>
            </>
          )}
        </div>
        {problem}
      </div>
    )
  const help = setup ? setup.help : kind.help
  const save = async (data: FormData) => {
    if (!setup) return model.saveForm(kind.id, Object.fromEntries((kind.fields ?? []).map(field => [field.key, String(data.get(field.key) ?? '')])))
    if (await model.saveClient(kind.id, client.trim(), String(data.get('secret') ?? '').trim())) setEditing(false)
  }
  return (
    <form
      className={stack}
      onSubmit={event => {
        event.preventDefault()
        void save(new FormData(event.currentTarget))
      }}
    >
      {setup ? (
        <>
          <p className="whitespace-pre-line">{setup.steps}</p>
          <label className="flex flex-col gap-1">
            Client ID
            <Input value={client} onChange={event => setClient(event.target.value)} />
          </label>
          <Entry field={{ key: 'secret', label: 'Client secret, if it has one', secret: true }} />
        </>
      ) : (
        kind.fields?.map(field => <Entry key={field.key} field={field} />)
      )}
      {problem}
      <div className={actions}>
        <Button type="submit" size="sm" variant="primary" disabled={busy || (!!setup && !client.trim())}>
          {setup ? 'Save' : 'Connect'}
        </Button>
        {cancel}
        {help && (
          <a href={help} target="_blank" rel="noreferrer">
            How to
          </a>
        )}
      </div>
    </form>
  )
}
