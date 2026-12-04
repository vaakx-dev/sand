import { isContextRecord, promptInput, type ContextRecord, type UserContent } from '@sand/chats/contract'
import type { Draft } from '@sand/composer/contract'
import { request, schema, type } from '@sand/host-hub/contract'
import { sessionSettings } from '@sand/model/contract'
import type { z } from 'zod'

const content = schema(z => z.custom<UserContent>(value => promptInput(z).safeParse([value]).success, 'Expected attached content'))

export const draft = schema(z => z.object({
  text: z.string(),
  items: z.array(content(z)),
  records: z.array(z.custom<ContextRecord>(isContextRecord)).optional(),
  settings: sessionSettings(z).optional(),
  target: z.object({ id: z.string(), cwd: z.string(), device: z.string() }).optional(),
  updated: z.number().optional(),
}) satisfies z.ZodType<Draft>)

export const draftsRead = request('drafts.read', { input: z => z.object({ key: z.string() }), output: type<Draft | null>() })

export const draftsAll = request('drafts.all', { input: z => z.object({}), output: type<Draft[]>() })

export const draftsWrite = request('drafts.write', { input: z => z.object({ key: z.string(), draft: draft(z).nullable() }), output: type<void>() })
