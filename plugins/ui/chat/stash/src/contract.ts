import { promptInput, type UserContent } from '@sand/chats/contract'
import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { z } from 'zod'

const content = schema(z => z.custom<UserContent>(value => promptInput(z).safeParse([value]).success, 'Expected attached content'))

export const stashed = schema(z => z.object({ text: z.string(), content: z.array(content(z)), chat: z.string() }))

export const entry = schema(z => stashed(z).extend({ id: z.string(), at: z.number() }))

export type Entry = z.output<ReturnType<typeof entry>>

export const stashList = request('stash.list', { input: z => z.object({}), output: type<Entry[]>() })

export const stashAdd = request('stash.add', { input: stashed, output: type<Entry>() })

export const stashRemove = request('stash.remove', { input: z => z.object({ id: z.string() }), output: type<void>() })

export const stashChange = wireEvent<Entry[]>('stash.change')
