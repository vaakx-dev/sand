import type { DiscoveredPc } from '@sand/devices-contract'
import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import { useEffect, useState } from 'react'
import { kindIcon, platformWords } from '../requests/words'
import { Empty, ErrorLine, Mark } from '../shared/parts'
import { pinCode } from '../shared/pin'
import type { Ui } from '../ui'
import { sourceWords } from './words'

export interface FoundPc {
  id: string
  name: string
  platform: string
  urls: DiscoveredPc[]
}

const rank = (pc: DiscoveredPc) => (pc.via === 'lan' ? 0 : 1)

export const groupFound = (list: DiscoveredPc[]): FoundPc[] => {
  const byId = new Map<string, FoundPc>()
  for (const pc of [...list].sort((a, b) => rank(a) - rank(b))) {
    const known = byId.get(pc.id) ?? { id: pc.id, name: pc.name, platform: pc.platform, urls: [] }
    byId.set(pc.id, { ...known, urls: [...known.urls, pc] })
  }
  return [...byId.values()]
}

export const description = (pc: FoundPc) => [platformWords(pc.platform), ...pc.urls.map(url => sourceWords[url.via])].filter(Boolean).join(' · ')
function FoundRow({ ui, pc }: { ui: Ui; pc: FoundPc }) {
  const [busy, setBusy] = useState(false)
  const join = ui.data.joins.joinOf(pc.id)
  const connect = async () => {
    const [first] = pc.urls
    if (!first) return
    setBusy(true)
    await ui.toasts.attempt(`Couldn’t ask ${pc.name} to let you in`, () => ui.data.joins.join(first.url, first.id))
    setBusy(false)
  }
  return (
    <DeviceRow
      lead={<Mark name={kindIcon('pc', pc.platform)} />}
      title={pc.name}
      detail={
        join ? (
          <>
            Tap Allow on {pc.name}
            {pinCode(join.code, 'sm')}
          </>
        ) : (
          description(pc)
        )
      }
    >
      {join ? (
        <Button size="sm" variant="ghost" onClick={() => void ui.toasts.attempt('Couldn’t cancel the request', () => ui.data.joins.cancel(join.id))}>
          Cancel
        </Button>
      ) : (
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void connect()}>
          Connect
        </Button>
      )}
    </DeviceRow>
  )
}
export function Found({ ui, useLink }: { ui: Ui; useLink(): void }) {
  const { found, outgoing } = ui.data.joins
  useEffect(() => {
    void found.refresh()
  }, [found])
  const pcs = groupFound(useSignal(found.value).filter(pc => !pc.paired))
  const joins = useSignal(outgoing.value)
  const waiting = pcs.map(pc => joins.find(join => join.pc === pc.id)).find(Boolean)
  const missing = useSignal(found.missing)
  const error = useSignal(found.error)
  return (
    <div className="flex flex-col gap-3">
      {!missing && (
        <DeviceSection title="PCs found on your network">
          {pcs.map(pc => (
            <FoundRow key={pc.id} {...{ ui, pc }} />
          ))}
          {!pcs.length && !error && <Empty>No PCs found yet. Still looking…</Empty>}
          {error && <ErrorLine text={`Couldn’t look for PCs: ${error}`} retry={found.refresh} />}
        </DeviceSection>
      )}
      {waiting ? (
        <p>
          {waiting.name} shows the same code on its own screen and on devices paired with it. Nothing paired with it? Run{' '}
          <code>sand devices approve {waiting.code}</code> on it.
        </p>
      ) : (
        <div>
          {!missing && 'Not listed? Check that sand is running on it and it’s on the same wifi or Tailscale. '}
          <Button variant="ghost" onClick={useLink}>
            {missing ? 'Pair it with a link' : 'Use a link instead'}
          </Button>
        </div>
      )}
    </div>
  )
}
