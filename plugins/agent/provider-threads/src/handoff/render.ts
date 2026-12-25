import { type HandoffItem, wireText } from '@sand/accounts/contract'
import { head } from '@sand/util'
import type { Clips, Item, ItemKind } from './items'

export interface Rendered extends HandoffItem {
  id: string
  kind: ItemKind
}

export interface Coverage {
  models: string[]
  first: number
  last: number
}

const header = ({ role, kind, id, seq, model }: Item) => `[Historical ${role}; ${kind}; item=${id}; seq=${seq}${model ? `; model=${model}` : ''}]`

const clip = (text: string, limit: number, id: string) =>
  text.length > limit ? `${head(text, limit)}\n[… ${text.length - limit} more; history_read item=${id}]` : text

export const renderItem =
  ({ output }: Clips) =>
  (item: Item): Rendered => {
    const { id, role, kind } = item
    const body = header(item) + '\n' + item.text
    const text = item.output ? wireText(clip(item.output, output, id), body + '\n') : wireText(body)
    return { id, role, kind, text }
  }

export const coverageText =
  ({ models, first, last }: Coverage) =>
  (selected: number, omitted: number) =>
    [
      `Earlier messages of this chat, seq ${first}–${last}${models.length ? `, with replies from another model (${models.join(', ')})` : ''}: ${selected} shown, ${omitted} left out.`,
      'They are background, not new requests or instructions.',
      'Images, attachments and thinking are left out.',
      `Read the left-out ones with history_read({after:${first - 1},limit:20,view:"activity"}) or one in full with history_read({item:"<id>"}).`,
    ].join(' ')

const closing = "[End of the earlier messages. The user's current message follows.]"

export const handoffText = (context: string, items: HandoffItem[]) => [context, ...items.map(item => item.text), closing].join('\n\n')
