import type { ContextRecord, Prompt, UserContent } from '@sand/chats/contract'
import type { SessionSettings, SettingsPatch } from '@sand/model/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import type { IconName } from '@sand/ui-kit/contract'
import type { Held } from '@sand/attachments/web/contract'
import type { DraftTarget } from '@sand/web-client/contract'
import { type Sig } from '@sand/reactive'
import type { ReactNode as Child } from 'react'
import { event, service, type Context, type Dispose } from 'drydock'

export type ComposerSlot = 'above' | 'banner' | 'start' | 'end' | 'tab'

export interface PlusEntry {
  icon(): IconName
  label(): string
  open: Sig<boolean>
  panel(): Child
  unusual(): string | undefined
  reset(): void
}

export type SendHold = () => string | undefined

export interface ComposerContent {
  text: string
  content: UserContent[]
}

export interface Dictation {
  savedText?(draft: string): string
  span?(): { from: number; to: number } | undefined
  release(): void
  update(text: string): boolean
  commit(text: string): boolean | 'edited'
  cancel(): void
}

export interface ComposerView {
  conversation(): string | undefined
  text(): string
  restore(saved: ComposerContent): void
  onSend(handler: () => void, signal: AbortSignal): void
  beforeSend(prepare: () => Promise<boolean>, signal: AbortSignal, savedText?: (draft: string) => string): void
  beginDictation(): Promise<Dictation>
}

export type SlotView = (here: ComposerView) => Child

export interface Aside extends ComposerContent {
  chat: string
}

export type AsideRun = (aside: Aside) => Promise<void>

export interface Draft {
  text: string
  items: UserContent[]
  records?: ContextRecord[]
  settings?: SessionSettings
  target?: DraftTarget
  updated?: number
}

export interface DraftStore {
  read(key: string): Promise<Draft | undefined>
  all(): Promise<Draft[]>
  write(key: string, draft: Draft | undefined): Promise<void>
}

export interface TriggerItem {
  label: string
  description?: string
  icon?: IconName
  path?: boolean
  partial?: boolean
}

export interface Trigger<T extends TriggerItem = TriggerItem> {
  char: string
  label: string
  items(query: string): T[] | Promise<T[]>
  accept(item: T): string | ContextRecord
}

export interface Command {
  name: string
  description: string
  run(chat: ChatRef | undefined): void | Promise<void>
}

export interface ChatRef {
  id: string
  pc?: string
}

export interface Suggestion {
  text: string
  dismiss(): void
}

export type Suggester = (chat: ChatRef) => Suggestion | undefined

export interface Sending {
  id: string
  conversation: string
  prompt: Prompt
  at: number
  failed: boolean
  caption(): string
  actions: MenuAction[]
}

export interface Destination {
  conversation: string
  device?: string
  draft?: DraftTarget
}

export interface Message {
  text: string
  items: Held[]
}

export interface Composer {
  view(): Child
  focus(): void
  value(): string
  set(text: string): void
  insert(text: string): void
  reference(record: ContextRecord): void
  quote(text: string): void
  attach(content: UserContent[]): void
  slot(where: ComposerSlot, view: SlotView, order?: number): Dispose
  shared(where: ComposerSlot, view: SlotView, order?: number): Dispose
  aside(run: AsideRun): Dispose
  placeholder(text: () => string | undefined): Dispose
  suggest(source: Suggester): Dispose
  hold(reason: SendHold): Dispose
  snapshot(): Promise<ComposerContent | undefined>
  restore(saved: ComposerContent): void
  clear(): void
  sendMenu(action: MenuAction): Dispose
  plus(entry: PlusEntry, order?: number): Dispose
  trigger<T extends TriggerItem>(trigger: Trigger<T>, order?: number): Dispose
  command(command: Command): Dispose
  settings(): SessionSettings
  choose(patch: SettingsPatch): void
  sending(): Sending[]
  send(to: Destination, message: Message): void
}

export interface Typing {
  idle(run: () => void): Dispose
}

export interface ThreadDraft extends DraftTarget {
  text: string
  attachments: number
  updated: number
}

export interface Drafts {
  list(): ThreadDraft[]
  remove(id: string): void
}

export const composer = service<Composer>('composer')
export const drafts = service<Drafts>('drafts')
export const draftStore = service<DraftStore>('drafts.store')
export const typing = service<Typing>('typing')
export const draftsChange = event<() => void>('drafts.change')

export const afterTyping = (ctx: Context, run: () => void): Dispose => {
  let done = false
  const once = () => {
    done = true
    run()
  }
  return ctx.watch(typing, found => {
    if (done) return
    if (!found) return once()
    return found.idle(once)
  })
}
