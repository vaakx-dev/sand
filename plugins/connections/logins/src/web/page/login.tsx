import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { useComputed } from '@sand/reactive'
import { Button } from '@sand/ui'
import { useState } from 'react'
import { useTask } from '../task'
import type { Login, Source } from '../../contract'
import { Access } from './access'
import { managers } from './managers/catalog'
import type { PageParts } from './model'
import { EditForm, Field } from './parts'
import { Uses } from './uses'
import { Values } from './values'

const deletes = (source: Source) =>
  source === 'sand'
    ? { title: 'Delete login', label: 'Delete', confirm: 'Delete this login for good? Bots and threads lose it right away.' }
    : {
        title: 'Remove from sand',
        label: 'Remove',
        confirm: `Remove this login from sand? It stays in ${managers[source].name}.`,
      }

function LoginPage({ parts, shown }: { parts: PageParts; shown: Login }) {
  const login = useComputed(() => parts.model.find(shown.id) ?? shown)
  const website = login.kind === 'website'
  const { title, label, confirm } = deletes(login.source)
  const [confirming, setConfirming] = useState(false)
  const { busy, failure, run } = useTask()
  return (
    <div className="flex flex-col gap-6">
      <DeviceSection title="Details">
        <EditForm
          save="Save"
          ready={v =>
            !!(v.name?.trim() && (!website || v.site?.trim()) && (v.name.trim() !== login.name || (website && v.site?.trim() !== login.site)))
          }
          submit={v => parts.model.change(login.id, { name: v.name!.trim(), ...(website && { site: v.site!.trim() }) })}
        >
          <Field name="name" label="Name" defaultValue={login.name} />
          {website && <Field name="site" label="Site" defaultValue={login.site} inputMode="url" />}
        </EditForm>
      </DeviceSection>
      <Values login={login} model={parts.model} />
      <Access parts={parts} login={login} />
      <Uses wire={parts.wire} id={login.id} />
      <DeviceRow title={title} detail={confirming ? confirm : failure}>
        {confirming && (
          <Button size="sm" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        )}
        <Button
          size="sm"
          disabled={busy}
          variant="danger"
          onClick={() => {
            if (!confirming) return setConfirming(true)
            setConfirming(false)
            void run(() => parts.model.remove(login.id))
          }}
        >
          {label}
        </Button>
      </DeviceRow>
    </div>
  )
}
export const loginPage = (parts: PageParts, shown: Login) => <LoginPage {...{ parts, shown }} />
