import type { Kit } from '@sand/ui-kit/contract'
import { extensionOf, type OpenFile } from '../../../contract'
import { epubView } from './epub/view'
import { odfView } from './odf/view'
import { rtfView } from './rtf/view'

export async function renderDocument(_kit: Kit, file: OpenFile) {
  const ext = extensionOf(file.name)
  if (ext === 'epub') return epubView(file)
  if (ext === 'rtf') return rtfView(file)
  return odfView(file)
}
