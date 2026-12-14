import { request, type, wireEvent } from '@sand/host-hub/contract'
import type { MarkdownFiles } from '@sand/markdown/contract'
import { service, type Dispose } from 'drydock'
import type { CSSProperties, ReactNode } from 'react'

export type FileContent = HTMLElement | ReactNode

export interface FoundFile {
  path: string
  name: string
  size: number
  modified: number
  type: string
  text: boolean
}

export type Found = { file: FoundFile } | { missing: string }

export interface OpenFile extends FoundFile {
  source(): Promise<string>
  blob(): Promise<Blob>
  bytes(): Promise<Uint8Array<ArrayBuffer>>
  content(): Promise<string>
  link(target: string, label: (Node | string)[]): Node | undefined
}

export interface FileFormat {
  id: string
  extensions: readonly string[]
  render(file: OpenFile): Promise<FileContent>
}

export interface FormatAddon {
  label: string
  files: string
  extensions: readonly string[]
}

export interface PictureLook {
  style: CSSProperties
  onClick(): void
}

export interface Picture {
  actual(): boolean
  toggle(): void
  element(look: PictureLook): ReactNode
}

export interface FileViewer {
  open(thread: string, mention: string): void
  files(thread: string): MarkdownFiles
  render(file: OpenFile): FileContent
  picture(picture: Picture): ReactNode
  format(format: FileFormat): Dispose
}

export const fileRoute = '/file'

export const fileStreamRoute = '/file-stream/'

export const decoderRoute = '/file-images/'

export const decoderUrl = `${decoderRoute}tiff-worker.js`

export const pdfAssetsRoute = '/pdf-assets/'

export const sqliteRoute = '/sqlite-assets/'

export const fileUrl = ({ path, modified }: FoundFile) => `${fileRoute}?${new URLSearchParams({ path, v: String(modified) })}`

export const formatAddons = {
  'file-pdf': { label: 'PDF', files: 'PDF documents', extensions: ['pdf'] },
  'file-office': { label: 'Office', files: 'Word, Excel and PowerPoint files', extensions: ['docx', 'xlsx', 'xlsm', 'pptx'] },
  'file-notebooks': { label: 'Notebooks', files: 'Jupyter notebooks', extensions: ['ipynb'] },
  'file-documents': { label: 'Documents', files: 'OpenDocument, EPUB and RTF files', extensions: ['odt', 'ods', 'odp', 'epub', 'rtf'] },
  'file-archives': { label: 'Archives', files: 'Zip, tar and gzip archives', extensions: ['zip', 'jar', 'tar', 'gz', 'tgz'] },
  'file-sqlite': { label: 'SQLite', files: 'SQLite databases', extensions: ['sqlite', 'sqlite3', 'db'] },
  'file-images': { label: 'More images', files: 'TIFF images', extensions: ['tif', 'tiff'] },
  'file-fonts': { label: 'Fonts', files: 'TrueType, OpenType and WOFF fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] },
  mermaid: { label: 'Mermaid', files: 'Mermaid diagrams', extensions: ['mmd', 'mermaid'] },
} satisfies Record<string, FormatAddon>

export const extensionOf = (name: string) => /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''

export const filesFind = request('files.find', {
  input: z => z.object({ thread: z.string().min(1), mention: z.string().min(1).max(4096) }),
  output: type<Found>(),
  callers: 'any',
})

export const filesStream = request('files.stream', {
  input: z => z.object({ path: z.string().min(1).max(4096) }),
  output: type<string>(),
  callers: 'any',
})

export const filesChanged = wireEvent<FoundFile>('files.changed')

export const filesShow = wireEvent<{ thread: string; path: string }>('files.show')

export const fileViewer = service<FileViewer>('fileViewer')
