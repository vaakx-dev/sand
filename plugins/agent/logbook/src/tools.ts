import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers, timestamp } from '@sand/util'
import { z } from 'zod'
import { detailsLimit, type Entry, logbookAdd, logbookChange, logbookRemove, logbookSearch, logbookTags, searchLimit, tagLimit, type TagUse, tagsMost, titleLimit, linksMost } from './contract'

const group: McpGroup = { name: 'logbook', label: 'Logbook', summary: 'add to, search, change and remove from the Logbook, the dated record of finished work' }

const always: McpTool['always'] = ['bot']

const id = z.string().describe('The entry id, from logbook_search')
const project = z.string().min(1).nullable().optional()
const title = z.string().trim().min(1).max(titleLimit).describe(`One line saying what was done, at most ${titleLimit} characters`)
const details = z
  .string()
  .trim()
  .max(detailsLimit)
  .describe(`A few sentences on what changed and why, with numbers and decisions; at most ${detailsLimit.toLocaleString('en')} characters`)
const links = z
  .array(z.string().trim().min(1))
  .max(linksMost)
  .describe('Links to the work: PR and commit URLs, and threads as thread:<thread id>')
const tags = z
  .array(z.string().trim().min(1).max(tagLimit))
  .max(tagsMost)
  .describe('A few short lowercase topics; reuse those logbook_tags lists')
const day = z.iso.date()

const addInput = z.object({
  project: project.describe('A project id, or null for none (default: your project)'),
  title,
  details: details.optional(),
  links: links.optional(),
  tags: tags.optional(),
})

const changeInput = z.object({
  id,
  project: project.describe('Move it to another project by id, or null for no project'),
  title: title.optional(),
  details: details.optional(),
  links: links.optional(),
  tags: tags.optional(),
})

const removeInput = z.object({ id })

const searchInput = z.object({
  query: z.string().optional().describe('Words to find in titles, details, tags and links; each word matches as a prefix'),
  project: project.describe('Only this project id, or null for none'),
  tag: z.string().optional().describe('Only entries with this tag'),
  from: day.optional().describe('Only work logged on or after this day, YYYY-MM-DD'),
  to: day.optional().describe('Only work logged before this day, YYYY-MM-DD'),
  limit: z.number().int().min(1).max(searchLimit).optional().describe('At most this many, newest first (default 50)'),
})

const tagsInput = z.object({ project: project.describe('Only this project id, or null for none') })

const addRules = 'Add to the Logbook, the dated record every thread and bot shares, only when the user asks: what was done or decided, and why.'

const searchRules = 'Search the Logbook, newest first, to find what was done or decided in a period, why, and the details of past work.'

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

const logbookTools: McpTool[] = [
  {
    name: 'logbook_add',
    description: addRules,
    input: addInput,
    access: 'operate',
    group: group.name,
    always,
    run: async (input, { call }) => {
      const { id, title } = await call(logbookAdd, input)
      return `Added entry ${id}: ${title}`
    },
  } satisfies McpTool<typeof addInput>,
  {
    name: 'logbook_search',
    description: searchRules,
    input: searchInput,
    access: 'read',
    group: group.name,
    always,
    run: async ({ from, to, ...input }, { call }) => {
      const found = await call(logbookSearch, { ...input, ...(from && { from: startOf(from) }), ...(to && { to: startOf(to) }) })
      return entriesText(found)
    },
  } satisfies McpTool<typeof searchInput>,
  {
    name: 'logbook_tags',
    description: 'List the Logbook tags in use, most used first',
    input: tagsInput,
    access: 'read',
    group: group.name,
    always,
    run: async (input, { call }) => tagsText(await call(logbookTags, input)),
  } satisfies McpTool<typeof tagsInput>,
  {
    name: 'logbook_change',
    description: 'Change a Logbook entry. What you leave out stays; links and tags replace the old lists',
    input: changeInput,
    access: 'operate',
    group: group.name,
    always,
    run: async (input, { call }) => {
      const { id, title } = await call(logbookChange, input)
      return `Changed entry ${id}: ${title}`
    },
  } satisfies McpTool<typeof changeInput>,
  {
    name: 'logbook_remove',
    description: 'Remove a Logbook entry for good, on every PC',
    input: removeInput,
    access: 'operate',
    group: group.name,
    always,
    run: async (input, { call }) => {
      await call(logbookRemove, input)
      return `Removed entry ${input.id}.`
    },
  } satisfies McpTool<typeof removeInput>,
]

const offerLogbookTools = (found: McpTools) => joinDisposers(found.group(group), ...logbookTools.map(tool => found.register(tool)))

export { offerLogbookTools }
