import type { DiffFile } from '@sand/git-diff/contract'
import type { DiffView } from '@sand/git-diff-view/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { derive, div, effect, list, show, sig, untrack } from '@vaakx-dev/vrui'
import { gitHeader, type HeaderModel } from './header'
import type { Changes } from './live'

interface ChangesViewDeps {
  kit: Kit
  diffView: DiffView
  changesOf(subject: Subject): Changes | undefined
  header: HeaderModel
}

const gone = () => Promise.reject(new Error('This file has no changes left'))

function changesView({ kit, diffView, changesOf, header }: ChangesViewDeps, subject: () => Subject) {
  const changes = derive(() => changesOf(subject()))
  const files = derive(() => changes.get()?.files ?? [])
  const patches = diffView.patches<DiffFile>(file => untrack(() => changes.get())?.patch(file) ?? gone())

  effect(() => {
    patches.files(files.get())
    untrack(() => patches.stale())
  })

  return div(
    { class: 'flex min-w-0 flex-col' },
    gitHeader(kit, header, subject),
    show(
      () => files.get().length > 0,
      () =>
        list(
          files,
          file => file.path,
          file => diffView.section(file, { patches, open: sig(false), body: patch => diffView.file(patch, { split: false }) }),
          div({ class: 'flex min-w-0 flex-col' }),
        ),
    ),
    show(
      () => files.get().length === 0,
      () => div({ class: 'p-4' }, kit.secondaryText('No uncommitted file changes.')),
    ),
  )
}

export { changesView, type ChangesViewDeps }
