import { derive, useSignal } from '@sand/reactive'
import { Icon, useSandTheme } from '@sand/ui'
import { ChevronDown, ChevronRight } from 'lucide'
import { useEffect, useMemo, useRef } from 'react'
import type { DiffHeadFile, DiffHeadOptions } from '../../contract'
import { FileKindMark, LineStat, PathLabel } from './diff-row'

export function DiffFileHead({ file, options }: { file: () => DiffHeadFile; options: DiffHeadOptions }) {
  const { tokens } = useSandTheme()
  const fileRef = useRef(file)
  fileRef.current = file
  const currentDerived = useMemo(() => derive(() => fileRef.current()), [])
  useEffect(() => () => currentDerived.dispose(), [currentDerived])
  const current = useSignal(currentDerived)
  const isOpen = useSignal(options.open)

  return (
    <div
      style={{
        position: 'sticky',
        top: 48,
        zIndex: 10,
        display: 'flex',
        height: 40,
        alignItems: 'center',
        gap: 8,
        borderBottom: `1px solid ${tokens.borderColor}`,
        backgroundColor: tokens.background,
        paddingRight: 12,
      }}
    >
      <button
        type="button"
        title={isOpen ? 'Collapse' : 'Expand'}
        aria-expanded={isOpen}
        onClick={() => options.open.set(!options.open.get())}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: '100%',
          flex: 1,
          minWidth: 0,
          padding: '0 12px',
          border: 'none',
          background: 'transparent',
          color: tokens.color,
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: 'inherit',
        }}
      >
        <span style={{ display: 'inline-flex', flexShrink: 0, color: tokens.colorMuted }}>
          <Icon node={isOpen ? ChevronDown : ChevronRight} size={14} />
        </span>
        <FileKindMark kind={current.kind} />
        {current.from ? (
          <span style={{ display: 'inline-flex', minWidth: 0, flexShrink: 1, alignItems: 'center', gap: 4 }}>
            <PathLabel path={current.from} />
            <span style={{ flexShrink: 0, color: tokens.colorMuted }}>→</span>
          </span>
        ) : null}
        <PathLabel path={current.path} />
        {options.tags ?? null}
        <span style={{ flex: 1 }} />
        <LineStat add={current.add} del={current.del} />
      </button>
      {options.actions ?? null}
    </div>
  )
}
