import { uuid } from '@sand/util'
import { readState, writePrivateJson } from '@sand/util/fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { type EscalationInput, isUserVisibleEscalation, type NeedsYouItem, needsYouItemSchema } from '../contract'

interface NeedsYouStore {
  list(): NeedsYouItem[]
  add(input: EscalationInput): Promise<NeedsYouItem>
  dismiss(id: string): Promise<boolean>
}

const savedSchema = z.array(needsYouItemSchema(z))

async function loadNeedsYou(home: string, pc: string, onChange: (items: NeedsYouItem[]) => void): Promise<NeedsYouStore> {
  const file = join(home, 'notify', 'needs-you.json')
  const loaded = (await readState(file, data => savedSchema.safeParse(data).data)) ?? []
  let items: NeedsYouItem[] = loaded.filter(item => isUserVisibleEscalation(item.role))
  let saving = Promise.resolve()

  function save() {
    const write = async () => {
      await mkdir(dirname(file), { recursive: true })
      await writePrivateJson(file, items)
    }
    saving = saving.catch(() => {}).then(write)
    return saving
  }

  return {
    list: () => [...items].sort((first, second) => second.at - first.at),
    async add(input) {
      if (!isUserVisibleEscalation(input.role)) {
        throw new Error(`Child agent role "${input.role}" cannot create a user-facing NeedsYou item`)
      }
      const item: NeedsYouItem = {
        id: uuid(),
        agentId: input.agentId,
        role: input.role,
        reason: input.reason,
        title: input.title,
        text: input.text,
        at: Date.now(),
        pc,
        ...(input.call && { call: input.call }),
        ...(input.fromChildId && { fromChildId: input.fromChildId }),
      }
      items = [item, ...items]
      await save()
      onChange(items)
      return item
    },
    async dismiss(id) {
      const next = items.filter(item => item.id !== id)
      if (next.length === items.length) return false
      items = next
      await save()
      onChange(items)
      return true
    },
  }
}

export { loadNeedsYou, type NeedsYouStore }
