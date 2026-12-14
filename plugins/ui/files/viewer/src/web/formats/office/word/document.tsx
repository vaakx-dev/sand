import { useSandTheme } from '@sand/ui'
import mammoth from 'mammoth'
import type { ReactNode } from 'react'
import type { OpenFile } from '../../../../contract'
import { openArchive } from '../archive'
import { viewable } from '../image'
import { OfficeNote } from '../note'
import { nodesOf } from './nodes'

const STYLES = ['u => u', "p[style-name='Title'] => h1:fresh"]

const imageSource = mammoth.images.imgElement(async image => {
  const bytes = new Uint8Array(await image.readAsArrayBuffer())
  if (!viewable(bytes, image.contentType)) return { src: '' }
  return { src: `data:${image.contentType};base64,${await image.readAsBase64String()}` }
})

const html = async (file: OpenFile) => {
  const archive = await openArchive(file)
  const packed = await archive.repack()
  const converted = await mammoth.convertToHtml({ arrayBuffer: packed.buffer }, { styleMap: STYLES, convertImage: imageSource })
  return converted.value
}

function WordDocumentView({ nodes }: { nodes: ReactNode[] }) {
  const { tokens } = useSandTheme()
  return (
    <div
      data-word=""
      style={{
        margin: '0 auto',
        width: '100%',
        maxWidth: 672,
        padding: '24px 20px',
        fontSize: 14,
        lineHeight: 1.6,
        color: tokens.color,
      }}
    >
      {nodes}
    </div>
  )
}

const wordDocument = async (file: OpenFile) => {
  const nodes = nodesOf(await html(file), file)
  if (nodes.length === 0) return <OfficeNote text="This document is empty." />
  return <WordDocumentView nodes={nodes} />
}

export { wordDocument }
