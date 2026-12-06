import type { Markdown } from '@sand/markdown/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Sig } from '@vaakx-dev/vrui'
import type { DiffView } from './contract'
import { patchStore } from './files/patches'
import { fileSection } from './files/section'
import { fileView } from './view/file'

export const diffFiles = (kit: Kit, markdown: Sig<Markdown | undefined>): DiffView => ({
  file: patch => fileView(kit, markdown, patch),
  patches: patchStore,
  section: (file, options) => fileSection(kit, file, options),
})
