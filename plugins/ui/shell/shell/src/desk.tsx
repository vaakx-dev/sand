import { useSignal } from '@sand/reactive'
import { useRef } from 'react'
import { Scrim, useDismissDrawer } from './drawer'
import { DeskFrames } from './frames'
import type { Model } from './model'
import { Sidebar } from './sidebar'

export function DeskView({ model }: { model: Model }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const current = useSignal(model.current)
  useSignal(model.routes.items)
  const screen = model.screens.get(current)

  useDismissDrawer(model, ref)

  return (
    <div ref={ref} style={{ position: 'relative', display: 'flex', minHeight: 0, minWidth: 0, flex: 1 }}>
      <Scrim model={model} />
      <Sidebar model={model} screen={screen} />
      {screen ? <DeskFrames model={model} built={screen} /> : <div style={{ flex: 1 }} />}
    </div>
  )
}
