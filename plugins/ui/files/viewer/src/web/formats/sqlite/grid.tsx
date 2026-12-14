import { useSandTheme } from '@sand/ui'
import { bytes, clip } from '@sand/util'
import type { CSSProperties } from 'react'
import type { SqlValue } from 'sql.js'
import type { Column, Page } from './database'

const SHOWN_CHARS = 200
const TITLE_CHARS = 2000
const NUMERIC_TYPE = /INT|REAL|FLOA|DOUB|NUM|DEC/i

export function SqliteGrid({ page }: { page: Page }) {
  const { tokens } = useSandTheme()

  const cellStyle: CSSProperties = {
    maxWidth: 256,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    borderBottom: `1px solid ${tokens.borderColor}`,
    padding: '4px 12px',
  }

  const renderCell = (value: SqlValue, idx: number) => {
    if (value === null) {
      return (
        <td key={idx} style={{ ...cellStyle, color: tokens.colorSubtle, fontStyle: 'italic' }}>
          NULL
        </td>
      )
    }
    if (value instanceof Uint8Array) {
      return (
        <td key={idx} style={{ ...cellStyle, color: tokens.colorSubtle }}>
          BLOB · {bytes(value.length)}
        </td>
      )
    }
    if (typeof value === 'number') {
      return (
        <td key={idx} style={{ ...cellStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
          {String(value)}
        </td>
      )
    }
    return (
      <td key={idx} style={cellStyle} title={clip(value, TITLE_CHARS)}>
        {clip(value, SHOWN_CHARS)}
      </td>
    )
  }

  const renderHeading = ({ name, type }: Column, idx: number) => (
    <th
      key={idx}
      style={{
        ...cellStyle,
        fontWeight: 400,
        textAlign: NUMERIC_TYPE.test(type) ? 'right' : 'left',
      }}
    >
      <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 500, color: tokens.color }}>{name}</span>
      {type ? <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', color: tokens.colorSubtle }}>{type}</span> : null}
    </th>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 12 }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ minWidth: '100%', borderCollapse: 'collapse', fontSize: 12, color: tokens.color }}>
          <thead>
            <tr>{page.columns.map(renderHeading)}</tr>
          </thead>
          <tbody>
            {page.rows.map((row, rowIdx) => (
              <tr key={rowIdx}>{row.map(renderCell)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {page.hiddenColumns > 0 ? (
        <div style={{ padding: '0 16px', fontSize: 12, color: tokens.colorMuted }}>{page.hiddenColumns.toLocaleString()} more columns not shown</div>
      ) : null}
    </div>
  )
}
