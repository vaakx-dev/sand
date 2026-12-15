import { bytes } from '@sand/util'
import type { OpenFile } from '../../../contract'

type Sniffed = 'pdf' | 'web page' | 'other'

const HEADER_BYTES = 1024

const PDF_MARK = '%PDF-'

const WEB_PAGE = /^(?:\u00EF\u00BB\u00BF)?\s*<(?:!doctype html|html|head|body)[\s>]/i

const sniffed = (start: string): Sniffed => {
  if (start.includes(PDF_MARK)) return 'pdf'
  return WEB_PAGE.test(start) ? 'web page' : 'other'
}

const sniff = async (blob: Blob) => sniffed(new TextDecoder('latin1').decode(await blob.slice(0, HEADER_BYTES).arrayBuffer()))

const MAX_BYTES = 200 * 1024 * 1024

const NOT_PDF = {
  'web page': "it's a web page saved under a .pdf name, not a PDF",
  other: "it isn't a PDF",
}

export const pdfBytes = async (file: Pick<OpenFile, 'size' | 'blob' | 'bytes'>) => {
  if (file.size > MAX_BYTES) throw new Error(`this file exceeds the ${bytes(MAX_BYTES)} PDF limit`)
  const kind = await sniff(await file.blob())
  if (kind !== 'pdf') throw new Error(NOT_PDF[kind])
  return file.bytes()
}

export { sniff }
