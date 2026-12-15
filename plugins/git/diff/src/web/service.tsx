import type { Markdown } from '@sand/markdown/contract'
import { type Sig, stored } from '@sand/reactive'
import type { DiffSelection, DiffView } from '../contract'
import { patchStore } from './files/patches'
import { DiffSectionView } from './files/section'
import { diffLayout, type DiffLook } from './layout/layout'
import { patchRows } from './patch/rows'
import { linePicker, type LinePicker } from './select/picker'
import { DiffFileView } from './view/file'
import { DiffFileHead } from './view/head'

export const diffFiles = (markdown: Sig<Markdown | undefined>): DiffView => {
  const pickers = new WeakMap<DiffSelection, LinePicker>()
  const look = stored<DiffLook>('sand.diff.view', 'unified')
  const head: DiffView['head'] = (file, options) => <DiffFileHead file={file} options={options} />
  return {
    selection() {
      const picker = linePicker()
      pickers.set(picker.selection, picker)
      return picker.selection
    },
    head,
    file: (patch, options) => <DiffFileView deps={{ markdown, picker: options.selection && pickers.get(options.selection) }} patch={patch} options={options} />,
    lines: patch => patchRows(patch).lines,
    patches: patchStore,
    section: (file, options) => <DiffSectionView head={head} file={file} options={options} />,
    layout: () => diffLayout(look),
  }
}
