import type { Branch, Entry, EntryPage } from '@sand/chats/contract'
import { request, schema, type } from '@sand/host-hub/contract'
import type { OpenedSession } from './relay'

const session = schema(z => z.object({ session: z.string() }))
const place = 'thread'

export interface SessionTail {
  entries: Entry[]
  partial: boolean
}

export const sessionRemove = request('session.remove', { input: session, output: type<boolean>(), place })
export const sessionOpen = request('session.open', { input: session, output: type<OpenedSession>(), place })
export const sessionTails = request('session.tails', {
  input: z => z.object({ sessions: z.array(z.string()).max(30), entries: z.number().int().min(1).max(20).optional() }),
  output: type<Record<string, SessionTail>>(),
  place,
})
export const sessionPage = request('session.page', {
  input: z => session(z).extend({ before: z.string(), limit: z.number().optional() }),
  output: type<EntryPage>(),
  place,
})
export const sessionSince = request('session.since', {
  input: z => session(z).extend({ after: z.union([z.number(), z.string()]) }),
  output: type<OpenedSession | null>(),
  place,
})
export const sessionEntries = request('session.entries', { input: session, output: type<Entry[]>(), place })
export const sessionCheckout = request('session.checkout', { input: z => session(z).extend({ entry: z.string().nullable() }), output: type<boolean>(), place })
export const sessionForks = request('session.forks', { input: session, output: type<Branch[][]>(), place })
export const uiFocus = request('ui.focus', { input: z => z.object({ session: z.string().optional() }), output: type<boolean>(), place })
export const uiWatch = request('ui.watch', { input: z => z.object({ sessions: z.array(z.string()) }), output: type<boolean>(), place })
