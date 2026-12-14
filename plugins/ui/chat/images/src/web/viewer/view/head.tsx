import { useSignal } from '@sand/reactive'
import { DomNode } from '@sand/ui'
import { useMemo } from 'react'
import type { ViewerModel } from './model'
import type { Kit } from '@sand/ui-kit/contract'
import { senderNames, type Picture } from '../gallery'

const dimensions = ({ source }: Picture) => {
  const block = 'block' in source ? source.block : undefined
  return block?.width && block.height ? `${block.width}×${block.height}` : undefined
}

const details = (shown: Picture) => [senderNames[shown.sender], dimensions(shown)].filter(Boolean).join(' · ')

export const viewerTitle = (shown: Picture | undefined) => shown?.name ?? 'Image'

export function ViewerTools({ kit, model }: { kit: Kit; model: ViewerModel }) {
  const index = useSignal(model.current)
  const shown = model.images[index]
  const count = model.images.length > 1 ? `${index + 1} of ${model.images.length}` : ''
  const controls = useMemo(() => kit.zoomControls(model.zoom), [kit, model])
  return (
    <div className="flex items-center gap-2">
      <div className="hidden items-center gap-2 tabular-nums md:flex">
        <span className="min-w-0 truncate text-xs text-neutral-500">{[shown && details(shown), count].filter(Boolean).join(' · ')}</span>
      </div>
      <DomNode node={controls} />
    </div>
  )
}
