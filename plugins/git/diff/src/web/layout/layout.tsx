import { derive, type Sig, sig, useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import type { DiffLayout } from '../../contract'

export type DiffLook = 'unified' | 'split'

const SPLIT_WIDTH = 720

function SplitToggleButton({ wide, preferred }: { wide: ReturnType<typeof derive<boolean>>; preferred: Sig<DiffLook> }) {
  const isWide = useSignal(wide)
  const look = useSignal(preferred)
  if (!isWide) return null
  const isSplit = look === 'split'
  return (
    <Button
      size="sm"
      variant={isSplit ? 'primary' : 'ghost'}
      title="Show old and new side by side"
      aria-pressed={isSplit}
      onClick={() => preferred.set(isSplit ? 'unified' : 'split')}
    >
      Split
    </Button>
  )
}

export const diffLayout = (preferred: Sig<DiffLook>): DiffLayout => {
  const width = sig(0)
  const wide = derive(() => width.get() >= SPLIT_WIDTH)
  const preferSplit = derive(() => preferred.get() === 'split')
  return {
    split: derive(() => wide.get() && preferSplit.get()),
    measure(element) {
      if (typeof ResizeObserver === 'undefined') return () => {}
      const observer = new ResizeObserver(entries => width.set(entries[0]?.contentRect.width ?? 0))
      observer.observe(element)
      return () => observer.disconnect()
    },
    splitButton: () => <SplitToggleButton wide={wide} preferred={preferred} />,
  }
}
