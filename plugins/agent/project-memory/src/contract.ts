import { request, schema, type } from '@sand/host-hub/contract'
import { type Entry, entryId, entrySchema, type Versions } from '@sand/memory/contract'

export interface EntryRef {
  project: string
  id: string
}

export interface Revision {
  project: string
  entry: Entry
}

export interface Exchanged {
  revisions: Revision[]
  wanted: EntryRef[]
}

export const projectMemorySpace = 'project'

export const projectId = schema(z => z.string().regex(/^[\w-]+$/))

const version = schema(z => z.object({ at: z.number(), hash: z.string() }))

const revisions = schema(z => z.array(z.object({ project: projectId(z), entry: entrySchema(z) })))

export const projectMemoryExchange = request('project-memory.exchange', {
  input: z => z.object({ versions: z.record(projectId(z), z.record(entryId(z), version(z))) }),
  output: type<Exchanged>(),
  callers: 'pc',
})

export const projectMemoryPut = request('project-memory.put', { input: z => z.object({ revisions: revisions(z) }), output: type<void>(), callers: 'pc' })

export type { Versions }
