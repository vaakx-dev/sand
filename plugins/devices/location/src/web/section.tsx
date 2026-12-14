import { settingMark } from '@sand/settings/contract'
import { type Sig, useSignal } from '@sand/reactive'
import { DeviceRow, DeviceSection, reactView } from '@sand/device-screen/web'
import { Switch } from '@sand/ui'
import { useState, useEffect } from 'react'
import { type Access, access } from './integrations/access'
import { ITEM } from './item'

interface SectionParts {
  sharing: Sig<boolean>
  toggle(): void
}

const ASKS_ONCE = 'Your browser asks once, the first time an agent needs it'

const ACCESS_LINES: Record<Access, string> = {
  insecure: 'Needs HTTPS, such as Tailscale HTTPS',
  missing: 'This browser can’t share a location',
  denied: 'Blocked. Allow location for sand in site settings',
  granted: 'Agents get this device’s precise location when they ask',
  prompt: ASKS_ONCE,
  unknown: ASKS_ONCE,
}

const OFF_LINE = 'Agents never get a location from this device'

const unable = (state: Access | undefined) => state === 'insecure' || state === 'missing'

const lineFor = (state: Access | undefined, sharing: boolean) => {
  if (state && unable(state)) return ACCESS_LINES[state]
  if (!sharing) return OFF_LINE
  return state ? ACCESS_LINES[state] : null
}

function Location({ sharing, toggle }: SectionParts) {
  const [state, setState] = useState<Access>()
  const enabled = useSignal(sharing)
  useEffect(() => {
    void access().then(setState)
  }, [])
  return (
    <DeviceSection title="On this device">
      <DeviceRow title={ITEM.label} detail={lineFor(state, enabled)} toggle {...settingMark(ITEM.id)}>
        <Switch checked={enabled} label={ITEM.label} disabled={unable(state)} onCheckedChange={toggle} />
      </DeviceRow>
    </DeviceSection>
  )
}

export const locationSection = (parts: SectionParts) => reactView(<Location {...parts} />)
