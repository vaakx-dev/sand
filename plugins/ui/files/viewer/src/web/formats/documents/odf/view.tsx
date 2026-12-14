import { Button, useSandTheme } from '@sand/ui'
import { plural } from '@sand/util'
import { type ReactNode, useEffect, useState } from 'react'
import { extensionOf, type OpenFile } from '../../../../contract'
import { Pictures } from '../pictures'
import { opened } from '../source'
import { descendants, parseXml } from '../xml'
import { MAX_COLUMNS, MAX_ROWS, type Sheet, sheetsOf } from './sheet'
import { styleLooks } from './styles'
import { imagePaths, odfBody, type Scope } from './text'

const MAX_SLIDES = 1_000

const columnName = (index: number): string => (index < 26 ? String.fromCharCode(65 + index) : `${columnName(Math.floor(index / 26) - 1)}${columnName(index % 26)}`)

function SheetTable({ sheet }: { sheet: Sheet }) {
  const { tokens } = useSandTheme()
  const columns = Array.from({ length: sheet.columns }, (_, index) => index)
  const headStyle = {
    border: `1px solid ${tokens.borderColor}`,
    backgroundColor: tokens.backgroundElevated,
    padding: '4px 8px',
    fontWeight: 400,
    color: tokens.colorMuted,
  }
  return (
    <div style={{ minWidth: 0, overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 12, color: tokens.color }}>
        <thead>
          <tr>
            <th style={headStyle} />
            {columns.map(index => (
              <th key={index} style={headStyle}>
                {columnName(index)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((cells, row) => (
            <tr key={row}>
              <th style={headStyle}>{row + 1}</th>
              {columns.map(index => {
                const cell = cells[index]
                return (
                  <td
                    key={index}
                    style={{
                      border: `1px solid ${tokens.borderColor}`,
                      padding: '4px 8px',
                      verticalAlign: 'top',
                      whiteSpace: 'pre-wrap',
                      textAlign: cell?.number ? 'right' : 'left',
                      fontVariantNumeric: cell?.number ? 'tabular-nums' : undefined,
                    }}
                  >
                    {cell?.text ?? ''}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function WorkbookView({ sheets }: { sheets: Sheet[] }) {
  const { tokens } = useSandTheme()
  const [chosen, setChosen] = useState(0)
  const sheet = sheets[chosen]
  const size = sheet ? `${plural(sheet.rows.length, 'row')}, ${plural(sheet.columns, 'column')}` : ''

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 12, padding: 16 }}>
      {sheets.length > 1 ? (
        <div role="tablist" aria-label="Sheets" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {sheets.map((item, index) => (
            <Button key={index} size="sm" variant={chosen === index ? 'primary' : 'ghost'} onClick={() => setChosen(index)}>
              {item.name}
            </Button>
          ))}
        </div>
      ) : null}
      {sheet ? (
        <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, color: tokens.colorMuted }}>
            {sheet.truncated ? `${size} shown; only the first ${MAX_ROWS} rows and ${MAX_COLUMNS} columns are shown` : size}
          </div>
          <SheetTable sheet={sheet} />
        </div>
      ) : null}
    </div>
  )
}

function OdfPicturesGuard({ pictures, children }: { pictures: Pictures; children: ReactNode }) {
  useEffect(() => () => pictures.revoke(), [pictures])
  return <div style={{ minWidth: 0 }}>{children}</div>
}

function OdfSlidesView({ scope, pages }: { scope: Scope; pages: Element[] }) {
  const { tokens } = useSandTheme()
  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 16, padding: 16 }}>
      <div style={{ fontSize: 12, color: tokens.colorMuted }}>{plural(pages.length, 'slide')}</div>
      {pages.map((page, index) => (
        <section
          key={index}
          style={{
            display: 'flex',
            minWidth: 0,
            flexDirection: 'column',
            gap: 8,
            borderRadius: 8,
            border: `1px solid ${tokens.borderColor}`,
            padding: 16,
          }}
        >
          <div style={{ fontSize: 12, color: tokens.colorMuted }}>Slide {index + 1}</div>
          <div style={{ fontSize: 14, lineHeight: 1.6, color: tokens.color }}>{odfBody(scope, page)}</div>
        </section>
      ))}
    </div>
  )
}

function OdfTextView({ scope, body }: { scope: Scope; body: Element }) {
  const { tokens } = useSandTheme()
  return <div style={{ padding: 16, fontSize: 14, lineHeight: 1.6, color: tokens.color }}>{odfBody(scope, body)}</div>
}

const odfView = async (file: OpenFile) => {
  const zip = await opened(file)
  const content = parseXml(await zip.text('content.xml'))
  if (extensionOf(file.name) === 'ods') return <WorkbookView sheets={sheetsOf(content)} />
  const pictures = new Pictures(zip)
  const scope = { looks: styleLooks(content), pictures: await pictures.load(imagePaths(content)) }
  if (extensionOf(file.name) === 'odp') {
    const pages = descendants(content, 'draw', 'page').slice(0, MAX_SLIDES)
    if (!pages.length) throw new Error('it has no slides')
    return (
      <OdfPicturesGuard pictures={pictures}>
        <OdfSlidesView scope={scope} pages={pages} />
      </OdfPicturesGuard>
    )
  }
  const body = descendants(content, 'office', 'text')[0]
  if (!body) throw new Error('it has no text')
  return (
    <OdfPicturesGuard pictures={pictures}>
      <OdfTextView scope={scope} body={body} />
    </OdfPicturesGuard>
  )
}

export { odfView }
