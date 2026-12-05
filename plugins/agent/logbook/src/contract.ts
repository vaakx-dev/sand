import { type Actor, request, schema, type, wireEvent } from '@sand/host-hub/contract'

export interface Author {
  owner: Actor['owner']
  id: string
  name: string
}

export interface Entry {
  id: string
  at: number
  updated: number
  project: string | null
  author: Author | null
  title: string
  details: string
  links: string[]
  tags: string[]
}

export interface Removed {
  id: string
  updated: number
  removed: true
}

export type Revision = Entry | Removed

export interface TagUse {
  tag: string
  count: number
}

export type Versions = Record<string, number>

export interface Exchanged {
  revisions: Revision[]
  wanted: string[]
}

export const titleLimit = 120

export const detailsLimit = 2000

export const searchLimit = 200

export const linksMost = 20

export const tagsMost = 10

export const tagLimit = 40

const title = schema(z => z.string().trim().min(1).max(titleLimit))

const details = schema(z => z.string().trim().max(detailsLimit))

const links = schema(z => z.array(z.string().trim().min(1)).max(linksMost))

const tags = schema(z =>
  z
    .array(z.string().trim().toLowerCase().min(1).max(tagLimit))
    .max(tagsMost)
    .transform(given => [...new Set(given)]),
)

const project = schema(z => z.string().min(1).nullable())

export const entryFields = schema(z => z.object({ project: project(z), title: title(z), details: details(z), links: links(z), tags: tags(z) }))

const author = schema(z => z.object({ owner: z.enum(['thread', 'bot', 'project']), id: z.string(), name: z.string() }).nullable())

const revision = schema(z =>
  z.union([
    z.object({ id: z.string().min(1), updated: z.number(), removed: z.literal(true) }),
    entryFields(z).extend({ id: z.string().min(1), at: z.number(), updated: z.number(), author: author(z) }),
  ]),
)

export const logbookAdd = request('logbook.add', {
  input: z => entryFields(z).partial({ project: true, details: true, links: true, tags: true }),
  output: type<Entry>(),
  callers: 'any',
})

export const logbookChange = request('logbook.change', {
  input: z => entryFields(z).partial().extend({ id: z.string() }),
  output: type<Entry>(),
  callers: 'any',
})

export const logbookRemove = request('logbook.remove', { input: z => z.object({ id: z.string() }), output: type<void>(), callers: 'any' })

export const logbookSearch = request('logbook.search', {
  input: z =>
    z.object({
      query: z.string().trim().optional(),
      project: project(z).optional(),
      tag: z.string().trim().toLowerCase().optional(),
      from: z.number().optional(),
      to: z.number().optional(),
      limit: z.number().int().min(1).max(searchLimit).optional(),
      offset: z.number().int().min(0).optional(),
    }),
  output: type<Entry[]>(),
  callers: 'any',
})

export const logbookTags = request('logbook.tags', { input: z => z.object({ project: project(z).optional() }), output: type<TagUse[]>(), callers: 'any' })

export const logbookExchange = request('logbook.exchange', {
  input: z => z.object({ versions: z.record(z.string(), z.number()) }),
  output: type<Exchanged>(),
  callers: 'pc',
})

export const logbookPut = request('logbook.put', { input: z => z.object({ revisions: z.array(revision(z)) }), output: type<void>(), callers: 'pc' })

export const logbookChanged = wireEvent<string[]>('logbook.change')
