import type { Kit } from '@sand/ui-kit/contract'
import { extensionOf, type OpenFile } from '../../../contract'
import { workbookView } from './sheet/view'
import { deckView } from './slides/view'
import { wordDocument } from './word/document'

export async function renderOffice(_kit: Kit, file: OpenFile) {
  const ext = extensionOf(file.name)
  if (ext === 'docx') return wordDocument(file)
  if (ext === 'pptx') return deckView(file)
  return workbookView(file)
}
