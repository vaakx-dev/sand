import { type OutgoingJoin, type PairLink } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import { useState } from 'react'
import { Button, Input } from '@sand/ui'
import { CopyBox, ErrorLine, Empty } from '../shared/parts'
import { pinCode } from '../shared/pin'
import type { Ui } from '../ui'
import type { AddDone } from './done'
import { othersThan } from './joining'
import { usePairLink } from './pair-link'
import { joinedText } from './words'

const pcUrl = (link: PairLink) => (link.links.find(share => share.route.kind === 'lan') ?? link.links[0])?.url

const minutesLeft = (link: PairLink) => Math.max(1, Math.round((link.expires - Date.now()) / 60_000))

export function Link({ ui, done }: { ui: Ui; done(result: AddDone): void }) {
  const { link, error, retry } = usePairLink(ui, 'pc', device => done({ title: `${device.name} joined your PCs`, text: joinedText(othersThan(ui, device.id)) }))
  const [pasted, setPasted] = useState('')
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState<OutgoingJoin>()
  const url = link && pcUrl(link)
  const connect = async () => {
    if (!pasted.trim() || busy) return
    setBusy(true)
    setFailure('')
    try {
      const join = await ui.data.joins.join(pasted.trim())
      if (join.code) setWaiting(join)
    } catch (error) {
      setFailure(`Couldn’t connect: ${errorMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <p>For a PC that isn’t found. Do this on one of the two PCs only.</p>
      <div>
        Copy this link to the other PC
        {error ? (
          <ErrorLine text={`Couldn’t make a link: ${error}`} retry={retry} />
        ) : !link ? (
          <Empty>Loading…</Empty>
        ) : !url ? (
          <ErrorLine text="Other PCs can’t reach this one yet. Turn on Open to your network or Reach from anywhere first." />
        ) : (
          <>
            <CopyBox text={url} />
            <p>Works once, within {minutesLeft(link)} minutes.</p>
          </>
        )}
      </div>
      <form
        onSubmit={event => {
          event.preventDefault()
          void connect()
        }}
      >
        Or paste the other PC’s link
        <div className="flex gap-2">
          <Input placeholder="Link from the other PC" aria-label="Link from the other PC" value={pasted} onChange={event => setPasted(event.target.value)} />
          <Button type="submit" disabled={busy || !pasted.trim()}>
            Paste and connect
          </Button>
        </div>
        {failure && <ErrorLine text={failure} />}
      </form>
      {waiting && (
        <div>
          Tap Allow on {waiting.name}. Check it shows this code:{pinCode(waiting.code, 'sm')}
        </div>
      )}
    </>
  )
}
