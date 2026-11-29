import type { ModelRow } from '@sand/model/contract'
import { tokens } from '@sand/util'

const effortText = ({ efforts, defaultEffort }: ModelRow) => {
  if (!efforts.length) return undefined
  const levels = `efforts ${efforts.join('/')}`
  return defaultEffort ? `${levels} (default ${defaultEffort})` : levels
}

const modelText = (row: ModelRow) => {
  const facts = [row.context && `${tokens(row.context)} context`, effortText(row), row.fast && 'fast mode', row.current && 'current'].filter(Boolean)
  return facts.length ? `- ${row.id} ${row.label}: ${facts.join(', ')}` : `- ${row.id} ${row.label}`
}

const modelList = (rows: ModelRow[]) => (rows.length ? rows.map(modelText).join('\n') : 'No models yet.')

export { modelList }
