import type { ModelRow } from '@sand/model/contract'
import { tokens } from '@sand/util'

const effortText = ({ efforts }: ModelRow) => (efforts.length ? `efforts ${efforts.join('/')}` : undefined)

const modelText = (row: ModelRow) => {
  const facts = [row.context && tokens(row.context), effortText(row), row.fast && 'fast', row.current && 'current'].filter(Boolean)
  return facts.length ? `- ${row.id} ${row.label}: ${facts.join(', ')}` : `- ${row.id} ${row.label}`
}

interface ModelFilter {
  query?: string
  provider?: string
}

const matchesProvider = (row: ModelRow, provider: string) => {
  const needle = provider.toLowerCase()
  const source = row.id.split('/')[0]?.toLowerCase() ?? ''
  return row.provider?.toLowerCase() === needle || source === needle
}

const matchesQuery = (row: ModelRow, query: string) => {
  const needle = query.toLowerCase()
  return (
    row.id.toLowerCase().includes(needle) ||
    row.label.toLowerCase().includes(needle) ||
    (row.provider?.toLowerCase().includes(needle) ?? false)
  )
}

const modelList = (rows: ModelRow[], filter?: ModelFilter) => {
  if (!rows.length) return 'No models yet.'
  const filtered = rows.filter(row => {
    if (filter?.provider && !matchesProvider(row, filter.provider)) return false
    if (filter?.query && !matchesQuery(row, filter.query)) return false
    return true
  })
  return filtered.length ? filtered.map(modelText).join('\n') : 'No matching models.'
}

export { type ModelFilter, modelList }
