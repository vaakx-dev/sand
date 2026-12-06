import { topLevelRoleSchema } from '@sand/agents/contract'
import { readState, writePrivateJson } from '@sand/util/fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { momentKindSchema, type Routed } from '../contract'

const savedSchema = z.array(
  z.object({
    agentId: z.string().min(1),
    role: topLevelRoleSchema(z),
    moment: z.object({ kind: momentKindSchema(z), title: z.string(), text: z.string(), leadNote: z.string().optional() }),
  }),
)

async function loadRouting(home: string, tell: (routed: Routed) => boolean) {
  const file = join(home, 'notify', 'routing.json')
  let held: Routed[] = (await readState(file, data => savedSchema.safeParse(data).data)) ?? []
  let saved = Promise.resolve()

  function save() {
    const write = async () => {
      await mkdir(dirname(file), { recursive: true })
      await writePrivateJson(file, held)
    }
    saved = saved.catch(() => {}).then(write)
    return saved
  }

  async function flush() {
    if (!held.length) return
    const kept = held.filter(routed => !tell(routed))
    if (kept.length === held.length) return
    held = kept
    await save()
  }

  async function route(routed: Routed) {
    if (!held.length && tell(routed)) return
    held = [...held, routed]
    await save()
    await flush()
  }

  return { route, flush }
}

export { loadRouting }
