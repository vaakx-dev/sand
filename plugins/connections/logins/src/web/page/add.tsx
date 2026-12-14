import { settingMark } from '@sand/settings/contract'
import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import { Fragment, useState } from 'react'
import { externalSources, loginKinds, type External, type Login, type LoginKind } from '../../contract'
import { managers } from './managers/catalog'
import { PickRows } from './managers/pick'
import type { LoginsModel } from './model'
import { EditForm, Field } from './parts'

export interface AddParts {
  model: LoginsModel
  added(login: Login): void
}

type Adding = LoginKind | External

const kindTitles: Record<LoginKind, string> = { website: 'Website login', key: 'Key or token' }

export function AddSection({ model, added }: AddParts) {
  const [opened, setOpened] = useState<Adding>()
  const state = useSignal(model.state)
  const close = () => setOpened(undefined)
  const finish = (login: Login) => {
    close()
    added(login)
  }
  const choices: Adding[] = [...loginKinds, ...externalSources.filter(source => state?.sources[source].status === 'ready')]
  return (
    <DeviceSection title="Add">
      {choices.map(kind => (
        <Fragment key={kind}>
          <DeviceRow title={kind === 'website' || kind === 'key' ? kindTitles[kind] : `From ${managers[kind].name}`} {...settingMark(`add-${kind}`)}>
            {opened !== kind && (
              <Button size="sm" onClick={() => setOpened(kind)}>
                Add
              </Button>
            )}
          </DeviceRow>
          {opened === kind &&
            (kind === 'website' ? (
              <EditForm
                save="Save login"
                cancel={close}
                ready={v => !!(v.site?.trim() && v.username && v.password)}
                submit={async v => {
                  const site = v.site!.trim(),
                    totp = v.totp?.trim()
                  finish(await model.add({ kind, site, name: v.name?.trim() || site, username: v.username!, password: v.password!, ...(totp && { totp }) }))
                }}
              >
                <Field name="site" label="Site" inputMode="url" placeholder="github.com" autoFocus />
                <Field name="name" label="Name" placeholder="Same as the site" />
                <Field name="username" label="Username or email" autoComplete="username" />
                <Field name="password" label="Password" type="password" autoComplete="current-password" />
                <Field name="totp" label="Authenticator setup key or otpauth:// link" type="password" placeholder="Only if the site asks for codes" />
              </EditForm>
            ) : kind === 'key' ? (
              <EditForm
                save="Save key"
                cancel={close}
                ready={v => !!(v.name?.trim() && v.value)}
                submit={async v => finish(await model.add({ kind, name: v.name!.trim(), value: v.value! }))}
              >
                <Field label="Name" name="name" placeholder="GitHub token" autoFocus />
                <Field name="value" label="Value" type="password" />
              </EditForm>
            ) : (
              <PickRows model={model} source={kind} finish={finish} close={close} />
            ))}
        </Fragment>
      ))}
    </DeviceSection>
  )
}
