import type { Kit } from '@sand/ui-kit/contract'
import { reactView, slot, Watch } from '@sand/web-client/web/contract'
import type { ComposerView } from '../contract'
import type { Slots } from './slots'

export const tab = ({ metaLine }: Kit, slots: Slots, hidden: () => boolean, here: ComposerView) => (
  <Watch source={() => hidden() || slots.empty('tab').get()}>
    {hiddenNow => (
      <div className="flex justify-end px-4 pb-1" hidden={hiddenNow}>
        {slot(metaLine(reactView(slots.host('tab', 'flex items-center gap-1', here))))}
      </div>
    )}
  </Watch>
)
