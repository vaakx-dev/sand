import type { PluginDetail, PluginRow } from '@sand/plugins/contract'
import { plural } from '@sand/util'

type RowStatus = PluginRow['status']

const STATUS_ORDER: RowStatus[] = ['failed', 'pending', 'starting', 'off', 'active', 'disposed']

const webProblem = ({ web }: PluginRow) => {
  const missing = web?.browser?.missing?.length ? `waiting for: ${web.browser.missing.join(', ')}` : undefined
  return web?.problem ?? web?.browser?.error ?? missing
}

const webStatus = ({ web }: PluginRow) => web?.browser?.status ?? 'pending'

const webFacts = (row: PluginRow) => {
  if (!row.web) return []
  const status = webStatus(row)
  const label = row.web.label && `"${row.web.label}"`
  return [status === row.status ? 'web' : `web ${status}`, label]
}

const facts = (row: PluginRow) => [
  row.status,
  row.addon && row.addon !== row.name && `add-on ${row.addon}`,
  ...webFacts(row),
  row.needs?.length && `needs ${row.needs.join(', ')}`,
  row.problem ?? webProblem(row),
]

const rowLine = (row: PluginRow) => `- ${row.name}: ${facts(row).filter(Boolean).join(', ')}`

const statusRank = (row: PluginRow) => STATUS_ORDER.indexOf(row.status)

const countsOf = (rows: PluginRow[]) =>
  STATUS_ORDER.map(status => [status, rows.filter(row => row.status === status).length] as const)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${count} ${status}`)
    .join(', ')

type PluginStatusFilter = 'failed' | 'off' | 'active' | 'all'

interface PluginListFilter {
  status?: PluginStatusFilter
  query?: string
}

const matchesPluginQuery = (row: PluginRow, query: string) => {
  const needle = query.toLowerCase()
  const fields = [row.name, row.addon, row.problem, webProblem(row), row.web?.label]
  return fields.some(value => value?.toLowerCase().includes(needle))
}

const matchesPluginStatus = (row: PluginRow, status: PluginStatusFilter | undefined, hasQuery: boolean) => {
  if (status === 'all') return true
  if (status) return row.status === status
  return hasQuery ? true : row.status !== 'active'
}

const pluginList = (rows: PluginRow[], filter?: PluginListFilter) => {
  if (!rows.length) return 'No plugins loaded.'
  const summary = `${plural(rows.length, 'plugin')}: ${countsOf(rows)}`
  const hasQuery = Boolean(filter?.query)
  const shown = rows
    .filter(row => {
      if (filter?.query && !matchesPluginQuery(row, filter.query)) return false
      return matchesPluginStatus(row, filter?.status, hasQuery)
    })
    .toSorted((a, b) => statusRank(a) - statusRank(b))
  const lines = [summary, ...shown.map(rowLine)]
  if (!filter?.status && !hasQuery) {
    const active = rows.filter(row => row.status === 'active').length
    if (active > 0) lines.push(`(${plural(active, 'active plugin')} omitted; pass status: "all" or query to list them)`)
  } else if (!shown.length) {
    lines.push('No matching plugins.')
  }
  return lines.join('\n')
}

const field = (name: string, value: string | undefined) => (value ? [`${name}: ${value}`] : [])

const listField = (name: string, values: string[] | undefined) => field(name, values?.join(', '))

const webLines = ({ web }: PluginDetail) => {
  if (!web) return []
  const state = [web.id, web.browser?.status ?? 'pending', web.bundled ? undefined : 'not bundled'].filter(Boolean).join(', ')
  return [
    `web: ${state}`,
    ...field('  label', web.label),
    ...field('  summary', web.summary),
    ...field('  problem', web.problem ?? web.browser?.error),
    ...listField('  waiting for', web.browser?.missing),
    ...listField('  injects', web.browser?.inject),
    ...listField('  needs', web.needs),
  ]
}

const pluginDetail = (detail: PluginDetail) =>
  [
    `${detail.name}: ${detail.status}`,
    ...field('folder', detail.folder),
    ...field('add-on', detail.addon),
    ...listField('needs', detail.needs),
    ...field('problem', detail.problem),
    ...webLines(detail),
    ...listField('provides', detail.provides),
    ...listField('hooks', detail.hooks),
    ...(detail.stack ? ['stack:', detail.stack] : []),
  ].join('\n')

export { type PluginListFilter, type PluginStatusFilter, pluginDetail, pluginList }
