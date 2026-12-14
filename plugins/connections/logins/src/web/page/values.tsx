import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { Button } from '@sand/ui'
import { useState } from 'react'
import type { Login } from '../../contract'
import { useTask } from '../task'
import { managers } from './managers/catalog'
import type { LoginsModel } from './model'
import { EditForm, Field } from './parts'

export function Values({ model, login }: { model: LoginsModel; login: Login }) {
  const [editing, setEditing] = useState(false)
  const [code, setCode] = useState(false)
  const { busy, failure, run } = useTask()
  const close = () => setEditing(false)
  const closeCode = () => setCode(false)
  const website = login.kind === 'website'
  const external = login.source === 'sand' ? null : `In ${managers[login.source].name}`
  return (
    <DeviceSection title={website ? 'Sign-in' : 'Key'}>
      <DeviceRow title={website ? 'Username and password' : 'Value'} detail={external}>
        {!external && !editing && (
          <Button size="sm" onClick={() => setEditing(true)}>
            Replace
          </Button>
        )}
      </DeviceRow>
      {editing && !external && (
        <EditForm
          save="Replace"
          done={close}
          cancel={close}
          ready={v => (website ? !!(v.username && v.password) : !!v.value)}
          submit={v => model.change(login.id, website ? { username: v.username!, password: v.password! } : { value: v.value! })}
        >
          {website ? (
            <>
              <Field label="Username or email" name="username" autoComplete="username" autoFocus />
              <Field label="Password" name="password" type="password" autoComplete="new-password" />
            </>
          ) : (
            <Field label="New value" name="value" type="password" autoFocus />
          )}
        </EditForm>
      )}
      {website && (!external || login.totp) && (
        <DeviceRow title="Authenticator" detail={external ?? (login.totp ? 'Set' : 'Not set')}>
          {!external && !code && (
            <>
              {login.totp && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => model.change(login.id, { totp: null }))}>
                  Remove
                </Button>
              )}
              <Button size="sm" onClick={() => setCode(true)}>
                {login.totp ? 'Replace' : 'Add'}
              </Button>
            </>
          )}
        </DeviceRow>
      )}
      {code && !external && (
        <EditForm
          save="Save"
          done={closeCode}
          cancel={closeCode}
          ready={v => !!v.secret?.trim()}
          submit={v => model.change(login.id, { totp: v.secret!.trim() })}
        >
          <Field name="secret" label="Setup key or otpauth:// link" type="password" autoFocus />
        </EditForm>
      )}
      {failure && (
        <p role="alert" className="text-danger-400">
          {failure}
        </p>
      )}
    </DeviceSection>
  )
}
