import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers, timestamp } from '@sand/util'
import { z } from 'zod'
import {
  detailsLimit,
  type Entry,
  linksMost,
  logbookAdd,
  logbookChange,
  logbookRemove,
  logbookSearch,
  logbookTags,
  searchLimit,
  tagLimit,
  tagsMost,
  type TagUse,
  titleLimit,
} from './contract'

type LogbookInput = z.output<typeof logbookInput>

const ACTIONS = ['add', 'search', 'tags', 'change', 'remove'] as const

const READ_ACTIONS = new Set<LogbookInput['action']>(['search', 'tags'])

const GROUP: McpGroup = {
  name: 'logbook',
  label: 'Logbook',
  summary: 'add to, search, change and remove from the Logbook, the dated record of finished work',
}

const ALWAYS: McpTool['always'] = ['bot']

const logbookInput = z.object({
  action: z.enum(ACTIONS).describe('The Logbook operation to perform'),
  id: z.string().optional().describe('Entry id from search (for change, remove)'),
  project: z.string().min(1).nullable().optional().describe('Project id, or null for none'),
  title: z.string().trim().min(1).max(titleLimit).optional().describe(`One line saying what was done, at most ${titleLimit} characters (for add, change)`),
  details: z
    .string()
    .trim()
    .max(detailsLimit)
    .optional()
    .describe(`What changed and why, at most ${detailsLimit.toLocaleString('en')} characters (for add, change)`),
  links: z.array(z.string().trim().min(1)).max(linksMost).optional().describe('PR/commit URLs or thread:<id> links (for add, change)'),
  tags: z.array(z.string().trim().min(1).max(tagLimit)).max(tagsMost).optional().describe('Short lowercase topics (for add, change)'),
  query: z.string().optional().describe('For search, prefix words to match in titles, details, tags, and links'),
  tag: z.string().optional().describe('For search, only entries with this tag'),
  from: z.iso.date().optional().describe('For search, only work logged on or after YYYY-MM-DD'),
  to: z.iso.date().optional().describe('For search, only work logged before YYYY-MM-DD'),
  limit: z.number().int().min(1).max(searchLimit).optional().describe('For search, maximum results newest first (default 50)'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

const startOf = (date: string) => new Date(`${date}T00:00`).getTime()

const entryText = ({ id, at, project, author, title, details, links, tags }: Entry) =>
  [
    [id, timestamp(at), project && `project ${project}`, author && `by ${author.name}`].filter(Boolean).join(', '),
    title,
    details,
    links.length && `Links: ${links.join(' ')}`,
    tags.length && `Tags: ${tags.join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n')

const entriesText = (entries: Entry[]) => (entries.length ? entries.map(entryText).join('\n\n') : 'No entries.')

const tagsText = (uses: TagUse[]) => (uses.length ? uses.map(({ tag, count }) => `${tag} (${count})`).join(', ') : 'No tags.')

async function runLogbook(input: LogbookInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'add': {
      const { id, title } = await call(logbookAdd, {
        project: input.project,
        title: required(input.title, 'title'),
        details: input.details,
        links: input.links,
        tags: input.tags,
      })
      return `Added entry ${id}: ${title}`
    }
    case 'search': {
      const found = await call(logbookSearch, {
        query: input.query,
        project: input.project,
        tag: input.tag,
        limit: input.limit,
        ...(input.from && { from: startOf(input.from) }),
        ...(input.to && { to: startOf(input.to) }),
      })
      return entriesText(found)
    }
    case 'tags':
      return tagsText(await call(logbookTags, { project: input.project }))
    case 'change': {
      const { id, title } = await call(logbookChange, {
        id: required(input.id, 'id'),
        project: input.project,
        title: input.title,
        details: input.details,
        links: input.links,
        tags: input.tags,
      })
      return `Changed entry ${id}: ${title}`
    }
    case 'remove': {
      const id = required(input.id, 'id')
      await call(logbookRemove, { id })
      return `Removed entry ${id}.`
    }
  }
}

const logbookTool: McpTool<typeof logbookInput> = {
  name: 'logbook',
  description: 'Add, search, list tags for, update, and remove entries in the shared Logbook.',
  input: logbookInput,
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  always: ALWAYS,
  run: runLogbook,
}

const offerLogbookTools = (found: McpTools) => joinDisposers(found.group(GROUP), found.register(logbookTool))

export { logbookTool, offerLogbookTools }
