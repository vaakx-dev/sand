import { EmptyState, Icon, IconButton, useSandTheme } from '@sand/ui'
import { bytes, errorMessage, plural } from '@sand/util'
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide'
import { useEffect, useState } from 'react'
import type { OpenFile } from '../../../contract'
import { type Database, openDatabase, PAGE_ROWS, type Page, type Table } from './database'
import { SqliteGrid } from './grid'

type Read = { kind: 'loading' } | { kind: 'ready'; page: Page; offset: number } | { kind: 'failed'; error: string }

const MAX_DATABASE_BYTES = 100 * 1024 * 1024
const count = (value: number) => value.toLocaleString()
const rowsLabel = (rows: number) => `${count(rows)} ${rows === 1 ? 'row' : 'rows'}`

const readPage = async (database: Database, table: Table, offset: number): Promise<Read> => {
  try {
    return { kind: 'ready', page: await database.page(table, offset), offset }
  } catch (error) {
    return { kind: 'failed', error: `Couldn't read ${table.name}: ${errorMessage(error)}` }
  }
}

const rangeOf = (table: Table, read: Read) => {
  if (read.kind !== 'ready') return table.kind === 'view' ? 'View' : rowsLabel(table.rows ?? 0)
  const { page, offset } = read
  const columns = plural(page.columns.length + page.hiddenColumns, 'column')
  if (page.rows.length === 0) return `No rows · ${columns}`
  const range = `Rows ${count(offset + 1)}–${count(offset + page.rows.length)}`
  return table.rows === undefined ? `${range} · ${columns}` : `${range} of ${count(table.rows)} · ${columns}`
}

const summary = (tables: Table[]) => {
  const views = tables.filter(table => table.kind === 'view').length
  const counts = [plural(tables.length - views, 'table'), views > 0 ? plural(views, 'view') : '']
  return counts.filter(Boolean).join(' · ')
}

function TablePane({ database, table, onBack }: { database: Database; table: Table; onBack: () => void }) {
  const { tokens } = useSandTheme()
  const [offset, setOffset] = useState(0)
  const [read, setRead] = useState<Read>({ kind: 'loading' })

  useEffect(() => {
    let active = true
    setRead({ kind: 'loading' })
    void readPage(database, table, offset).then(found => {
      if (active) setRead(found)
    })
    return () => {
      active = false
    }
  }, [database, table, offset])

  const more = read.kind === 'ready' && read.page.more

  return (
    <div style={{ display: 'flex', flex: 1, flexDirection: 'column' }}>
      <div
        style={{
          display: 'flex',
          minHeight: 48,
          flexShrink: 0,
          alignItems: 'center',
          gap: 4,
          borderBottom: `1px solid ${tokens.borderColor}`,
          padding: '0 8px',
        }}
      >
        <IconButton size="sm" label="Back to tables" title="Back to tables" icon={<Icon node={ArrowLeft} size={16} />} onClick={onBack} />
        <div style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column' }}>
          <span style={{ fontSize: 13, fontWeight: 500, color: tokens.color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{table.name}</span>
          <span style={{ fontSize: 12, color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rangeOf(table, read)}</span>
        </div>
        <IconButton
          size="sm"
          label="Previous rows"
          title="Previous rows"
          disabled={offset === 0}
          icon={<Icon node={ChevronLeft} size={15} />}
          onClick={() => setOffset(o => Math.max(0, o - PAGE_ROWS))}
        />
        <IconButton
          size="sm"
          label="Next rows"
          title="Next rows"
          disabled={!more}
          icon={<Icon node={ChevronRight} size={15} />}
          onClick={() => setOffset(o => o + PAGE_ROWS)}
        />
      </div>
      {read.kind === 'loading' ? (
        <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading…</div>
      ) : read.kind === 'failed' ? (
        <div style={{ padding: 8 }}>
          <EmptyState title={read.error} />
        </div>
      ) : read.page.rows.length > 0 ? (
        <SqliteGrid page={read.page} />
      ) : (
        <div style={{ padding: '8px 16px' }}>
          <EmptyState title={`This ${table.kind} has no rows.`} />
        </div>
      )}
    </div>
  )
}

function DatabaseBrowser({ database, tables }: { database: Database; tables: Table[] }) {
  const { tokens } = useSandTheme()
  const [openTable, setOpenTable] = useState<Table | undefined>(undefined)

  useEffect(() => () => database.close(), [database])

  if (openTable) return <TablePane database={database} table={openTable} onBack={() => setOpenTable(undefined)} />

  if (tables.length === 0) {
    return (
      <div style={{ padding: '12px 16px' }}>
        <EmptyState title="This database has no tables." />
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div style={{ padding: '12px 16px 0', fontSize: 12, color: tokens.colorMuted }}>{summary(tables)}</div>
      <div style={{ display: 'flex', flexDirection: 'column', padding: 8 }}>
        {tables.map(table => (
          <button
            key={table.name}
            type="button"
            onClick={() => setOpenTable(table)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              minHeight: 36,
              padding: '6px 8px',
              border: 'none',
              borderRadius: 6,
              background: 'transparent',
              color: tokens.color,
              cursor: 'pointer',
              textAlign: 'left',
              fontFamily: 'inherit',
              fontSize: 13,
            }}
          >
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{table.name}</span>
            <span style={{ fontSize: 12, color: tokens.colorMuted, flexShrink: 0 }}>{table.kind === 'view' ? 'View' : rowsLabel(table.rows ?? 0)}</span>
            <Icon node={ChevronRight} size={14} color={tokens.colorSubtle} />
          </button>
        ))}
      </div>
    </div>
  )
}

const tablesOf = async (database: Database) => {
  try {
    return await database.tables()
  } catch (error) {
    database.close()
    throw error
  }
}

const databaseView = async (file: OpenFile) => {
  if (file.size > MAX_DATABASE_BYTES) throw new Error(`It's ${bytes(file.size)}; the viewer opens databases up to ${bytes(MAX_DATABASE_BYTES)}`)
  const database = await openDatabase(await file.bytes())
  const tables = await tablesOf(database)
  return <DatabaseBrowser database={database} tables={tables} />
}

export { databaseView }
