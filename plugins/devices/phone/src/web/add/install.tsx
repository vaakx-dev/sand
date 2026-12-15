import type { InstallGrant, InstallPlatform, PublishedRoute } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import { useSignal } from '@sand/reactive'
import { useEffect, useState, useRef } from 'react'
import { CopyBox, Options, ErrorLine, Empty } from '../shared/parts'
import { lifeWords } from '../shared/time'
import type { Ui } from '../ui'

type Over = 'lan' | 'tailscale'

const systems: { value: InstallPlatform; label: string }[] = [
  { value: 'win32', label: 'Windows' },
  { value: 'darwin', label: 'macOS' },
  { value: 'linux', label: 'Linux' },
]

const routeOver = (routes: PublishedRoute[], over: Over) => {
  const matching = routes.filter(route => route.kind === over)
  return matching.find(route => route.url.startsWith('https:')) ?? matching[0]
}

export function Install({ ui }: { ui: Ui }) {
  const [platform, setPlatform] = useState<InstallPlatform>()
  const [picked, setPicked] = useState<Over>()
  const routes = useSignal(ui.data.home.network.value)?.routes ?? []
  const over = picked ?? (routeOver(routes, 'lan') ? 'lan' : 'tailscale')
  const url = routeOver(routes, over)?.url
  const [grant, setGrant] = useState<InstallGrant>()
  const previous = useRef<InstallGrant | undefined>(undefined)
  const [error, setError] = useState('')
  const [attempts, retry] = useState(0)
  const name = ui.data.nameOf(ui.data.homeId())
  const sequence = useRef(0)
  useEffect(() => {
    const request = ++sequence.current
    setError('')
    setGrant(undefined)
    if (!platform || !url) return
    const cancel = (old: InstallGrant) => void ui.toasts.attempt('Couldn’t cancel the old install command', () => ui.data.installs.cancel(old.id))
    void ui.data.installs.create(platform, url).then(
      next => {
        if (request !== sequence.current) return cancel(next)
        if (previous.current) cancel(previous.current)
        previous.current = next
        setGrant(next)
      },
      failure => {
        if (request === sequence.current) setError(errorMessage(failure))
      },
    )
  }, [ui, platform, url, attempts])
  return (
    <>
      <div>
        What does the new PC run?
        <Options<InstallPlatform> label="System of the new PC" items={systems} value={platform} select={setPlatform} />
      </div>
      <div>
        The new PC reaches {name} over
        <Options<Over>
          label="How the new PC reaches this one"
          items={[
            { value: 'lan', label: 'Home wifi', disabled: !routeOver(routes, 'lan') },
            { value: 'tailscale', label: 'Tailscale', disabled: !routeOver(routes, 'tailscale') },
          ]}
          value={over}
          select={setPicked}
        />
      </div>
      {!platform ? (
        <p>Pick one to get the install command.</p>
      ) : !url ? (
        <ErrorLine text={`Other PCs can’t reach ${name} yet. Turn on Open to your network or Reach from anywhere first.`} />
      ) : error ? (
        <ErrorLine text={`Couldn’t make the install command: ${error}`} retry={() => retry(n => n + 1)} />
      ) : !grant ? (
        <Empty>Loading…</Empty>
      ) : (
        <>
          <div>
            {platform === 'win32' ? 'Paste this into PowerShell on the new PC' : 'Paste this into a terminal on the new PC'}
            <CopyBox text={grant.command} />
          </div>
          <p>
            It downloads sand from GitHub and joins your PCs, no Allow needed. The command works once, for {lifeWords(grant.expires)}, even if you close this.
            Progress shows in your PCs list.
          </p>
        </>
      )}
    </>
  )
}
