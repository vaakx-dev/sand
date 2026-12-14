import type { Wire } from '@sand/devices-contract'
import { ago, exactTime } from '@sand/util'
import { DeviceSection, DeviceRow } from '@sand/device-screen/web'
import { Button } from '@sand/ui'
import { useEffect, useState } from 'react'
import { errorMessage } from '@sand/util'
import { loginUses, type Grant, type Use, type UseAction } from '../../contract'

const actions: Record<UseAction, string> = { fill: 'Signed in', code: 'Made a sign-in code', env: 'Used in a command', input: 'Passed to a tool' }

const grants: Record<Grant, string> = { bot: 'the bot may use it', thread: 'given to the thread', user: 'you allowed it' }

const detailOf = ({ action, site, grant }: Use) => `${actions[action]}${site ? ` on ${site}` : ''} · ${grants[grant]}`

export function Uses({ wire, id }: { wire: Wire; id: string }) {
  const [uses, setUses] = useState<Use[]>()
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    void wire.call(loginUses, { id }).then(
      items => {
        if (active) setUses(items.toSorted((a, b) => b.at - a.at))
      },
      error => {
        if (active) setFailure(errorMessage(error))
      },
    )
    return () => {
      active = false
    }
  }, [id, wire, retry])
  return (
    <DeviceSection title="Used">
      {failure ? (
        <p role="alert">
          {failure}
          <Button
            onClick={() => {
              setFailure('')
              setRetry(n => n + 1)
            }}
          >
            Retry
          </Button>
        </p>
      ) : !uses ? (
        <p>Loading…</p>
      ) : !uses.length ? (
        <p>Not used yet.</p>
      ) : (
        uses.map(use => (
          <DeviceRow key={`${use.at}:${use.conversation}:${use.action}`} title={use.title} detail={detailOf(use)}>
            <span title={exactTime(use.at)}>{ago(use.at)}</span>
          </DeviceRow>
        ))
      )}
    </DeviceSection>
  )
}
