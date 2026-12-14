import { slot, reactView } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { AppUpdate } from '../app/update'
import type { Fleet } from '../fleet/model'
import { appSection } from './app'
import { channelSection } from './channel'
import { latestSection } from './latest'
import { noticesSection } from './notices'
import { pcsSection } from './pcs'

export const updatesPage = (kit: Kit, fleet: Fleet, open: () => void, app: AppUpdate | undefined): HTMLElement =>
  reactView(
    <div className="flex flex-col gap-6">
      {slot(noticesSection(kit, fleet))}
      {slot(latestSection(kit, fleet, open))}
      {slot(app && appSection(kit, app))}
      {slot(pcsSection(kit, fleet))}
      {slot(channelSection(kit, fleet))}
    </div>,
  )
