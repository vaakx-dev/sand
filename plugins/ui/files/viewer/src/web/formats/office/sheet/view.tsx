import { Button, useSandTheme } from '@sand/ui'
import { useMemo, useState } from 'react'
import type { OpenFile } from '../../../../contract'
import { openArchive } from '../archive'
import { Awaited } from '../awaited'
import { OfficeNote } from '../note'
import { SheetGrid } from './grid'
import { type Sheet, type SheetEntry, type Workbook, workbookOf } from './workbook'

function SheetPane({ book, entry }: { book: Workbook; entry: SheetEntry }) {
  const { tokens } = useSandTheme()
  const pending = useMemo(() => book.sheet(entry), [book, entry])
  return (
    <Awaited
      pending={pending}
      failure={`Couldn't read the sheet ${entry.name}`}
      shown={(sheet: Sheet) =>
        sheet.rows.length === 0 ? (
          <OfficeNote text="This sheet is empty." />
        ) : (
          <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
            {sheet.clipped ? (
              <div style={{ flexShrink: 0, padding: '6px 12px', fontSize: 12, color: tokens.colorMuted }}>
                This sheet is too large to show whole. Showing its first part.
              </div>
            ) : null}
            <SheetGrid sheet={sheet} name={entry.name} />
          </div>
        )
      }
    />
  )
}

function WorkbookView({ book }: { book: Workbook }) {
  const { tokens } = useSandTheme()
  const [selected, setSelected] = useState(0)
  const current = book.sheets[selected]!

  return (
    <div style={{ display: 'flex', minHeight: 0, flex: 1, flexBasis: '0px', flexDirection: 'column' }}>
      <div
        role="tablist"
        aria-label="Sheets"
        style={{
          display: 'flex',
          flexShrink: 0,
          gap: 4,
          overflowX: 'auto',
          borderBottom: `1px solid ${tokens.borderColor}`,
          padding: '6px 8px',
        }}
      >
        {book.sheets.map((entry, index) => (
          <Button key={index} size="sm" variant={selected === index ? 'primary' : 'ghost'} onClick={() => setSelected(index)}>
            {entry.name}
          </Button>
        ))}
      </div>
      <SheetPane book={book} entry={current} />
    </div>
  )
}

const workbookView = async (file: OpenFile) => {
  const book = await workbookOf(await openArchive(file))
  if (book.sheets.length === 0) return <OfficeNote text="This workbook has no sheets to show." />
  return <WorkbookView book={book} />
}

export { workbookView }
