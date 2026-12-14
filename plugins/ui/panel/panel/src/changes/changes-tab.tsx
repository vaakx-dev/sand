import type { DiffFile } from '@sand/git-diff/contract'
import type { DiffView } from '@sand/git-diff-view/contract'
import { derive, sig, type Sig, untrack, useSignal } from '@sand/reactive'
import { useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { useEffect, useMemo, useRef } from 'react'
import { GitHeader, type HeaderModel } from './header'
import type { Changes } from './live'

export interface ChangesViewDeps {
  kit: Kit
  diffView: DiffView
  changesOf(subject: Subject): Changes | undefined
  header: HeaderModel
}

const gone = () => Promise.reject(new Error('This file has no changes left'))

export function ChangesTabView({ deps, subject }: { deps: ChangesViewDeps; subject: () => Subject }) {
  const { tokens } = useSandTheme()
  const readChangesRef = useRef(() => deps.changesOf(subject()))
  readChangesRef.current = () => deps.changesOf(subject())
  const changesDerived = useMemo(() => derive(() => readChangesRef.current()), [])
  useEffect(() => () => changesDerived.dispose(), [changesDerived])
  const changes = useSignal(changesDerived)
  const files = changes?.files ?? []
  const changesRef = useRef(changes)
  changesRef.current = changes

  const patches = useMemo(
    () => deps.diffView.patches<DiffFile>(file => changesRef.current?.patch(file) ?? gone()),
    [deps.diffView],
  )

  const fileSignalsRef = useRef(new Map<string, { file: Sig<DiffFile>; open: Sig<boolean> }>())

  useEffect(() => {
    patches.files(files)
    untrack(() => patches.stale())
  }, [patches, files])

  const entries = files.map(file => {
    let slot = fileSignalsRef.current.get(file.path)
    if (!slot) {
      slot = { file: sig(file), open: sig(false) }
      fileSignalsRef.current.set(file.path, slot)
    } else {
      slot.file.set(file)
    }
    return { path: file.path, slot }
  })

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
      <GitHeader kit={deps.kit} model={deps.header} subject={subject} />
      {files.length > 0 ? (
        <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
          <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '16px 12px 8px' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: tokens.colorMuted }}>Changed files</span>
            <span style={{ fontSize: 11, color: tokens.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>
              {files.length} {files.length === 1 ? 'file' : 'files'}
            </span>
          </div>
          <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
            {entries.map(({ path, slot }) => (
              <div key={path}>
                {deps.diffView.section(slot.file, {
                  patches,
                  open: slot.open,
                  body: patch => deps.diffView.file(patch, { split: false }),
                })}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ padding: 16, fontSize: 13, color: tokens.colorMuted }}>No uncommitted file changes.</div>
      )}
    </div>
  )
}
