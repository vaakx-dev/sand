import { readState, writePrivateJson } from '@sand/util/fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { momentKindSchema, type Routed } from '../contract'

const savedSchema = z.array(
  z.object({
    source: z.object({ owner: z.enum(['thread', 'bot', 'project']), id: z.string().min(1) }),
    moment: z.object({ kind: momentKindSchema(z), title: z.string(), text: z.string(), leadNote: z.string().optional() }),
  }),
)

export const loadRouting = async (home: string, tell: (routed: Routed) => boolean) => {
  const file = join(home, 'notify', 'routing.json')
  let held: Routed[] = (await readState(file, data => savedSchema.safeParse(data).data)) ?? []
  let saved = Promise.resolve()

  const save = () => {
    const write = async () => {
      await mkdir(dirname(file), { recursive: true })
      await writePrivateJson(file, held)
    }
    saved = saved.catch(() => {}).then(write)
    return saved
  }

  const flush = async () => {
    if (!held.length) return
    const kept = held.filter(routed => !tell(routed))
    if (kept.length === held.length) return
    held = kept
    await save()
  }

  const route = async (routed: Routed) => {
    if (!held.length && tell(routed)) return
    held = [...held, routed]
    await save()
    await flush()
  }

  return { route, flush }
}
