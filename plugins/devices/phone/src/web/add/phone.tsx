import { type PairLink } from '@sand/devices-contract'
import { useState } from 'react'
import { Banner, Button } from '@sand/ui'
import { Centered, CopyBox, Options, ErrorLine, Empty } from '../shared/parts'
import type { Ui } from '../ui'
import type { AddDone } from './done'
import { usePairLink } from './pair-link'

type Reach = 'anywhere' | 'home'

const urlFor = (link: PairLink | undefined, reach: Reach) =>
  link?.links.find(share => (reach === 'anywhere' ? share.route.kind === 'tailscale' && share.url.startsWith('https:') : share.route.kind === 'lan'))?.url

const minutesLeft = (link: PairLink) => Math.max(1, Math.round((link.expires - Date.now()) / 60_000))

const reachNote = (reach: Reach) =>
  reach === 'anywhere' ? 'The phone needs Tailscale, signed in to your account.' : 'The phone can only use sand while it’s on your home wifi.'

export function Phone({ ui, done }: { ui: Ui; done(result: AddDone): void }) {
  const [picked, setPicked] = useState<Reach>()
  const [busy, setBusy] = useState(false)
  const { link, error, retry } = usePairLink(ui, 'device', device =>
    done({
      title: `${device.name} joined`,
      text: `${device.name} can use all your PCs, ${reach === 'anywhere' ? 'at home and away' : 'while it’s on your home wifi'}.`,
      again: true,
    }),
  )
  const reach = picked ?? (urlFor(link, 'anywhere') ? 'anywhere' : 'home')
  const url = urlFor(link, reach)
  const turnOn = async () => {
    setBusy(true)
    await ui.toasts.attempt('Couldn’t turn on Reach from anywhere', () => ui.data.home.setHttps(true))
    setBusy(false)
  }
  return (
    <>
      <Options<Reach>
        label="Where the phone can use sand"
        value={reach}
        select={setPicked}
        items={[
          { value: 'anywhere', label: 'Anywhere (Tailscale)', disabled: !urlFor(link, 'anywhere') },
          { value: 'home', label: 'Home wifi only', disabled: !urlFor(link, 'home') },
        ]}
      />
      {link && !urlFor(link, 'anywhere') && (
        <Banner
          title="To use it anywhere, turn on Reach from anywhere first."
          action={
            <Button size="sm" disabled={busy} onClick={turnOn}>
              Turn on
            </Button>
          }
        />
      )}
      {error ? (
        <ErrorLine text={`Couldn’t make a pairing link: ${error}`} retry={retry} />
      ) : !link ? (
        <Empty>Loading…</Empty>
      ) : !url ? (
        <ErrorLine text="Phones can’t reach this PC yet. Turn on Open to your network on the Devices page." />
      ) : (
        <>
          <Centered>
            {ui.qr(url)}
            <p>Scan with the phone’s camera, or open the link on it.</p>
          </Centered>
          <CopyBox text={url} />
          <div>
            Waiting for a device…
            <p>
              Works once, within {minutesLeft(link)} minutes. {reachNote(reach)}
            </p>
          </div>
        </>
      )}
    </>
  )
}
