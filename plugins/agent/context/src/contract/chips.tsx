import { type DomContent as Child, reactView } from '@sand/web-client/web/contract'
import type { ContextLink, ContextRecord } from '@sand/chats/contract'
import type { IconName } from '@sand/ui-kit/contract'
import { service, type Context, type Dispose } from 'drydock'

export type ChipLink = Pick<ContextLink, 'kind' | 'id' | 'label'>

export interface ChipAction {
  label: string
  run(record: ContextRecord): void
}

export interface ChipKind {
  kind: string
  title: string
  icon: IconName
  lead?(record: ContextRecord): Child
  details?(record: ContextRecord): Child
  action?: ChipAction
}

export interface ContextChips {
  register(kind: ChipKind): Dispose
  chip(link: ChipLink, record?: ContextRecord): HTMLElement
  open(record: ContextRecord): void
}

export const contextChips = service<ContextChips>('contextChips')

export const drawChip = (ctx: Pick<Context, 'get'>) => (link: ChipLink, record?: ContextRecord) =>
  ctx.get(contextChips)?.chip(link, record) ?? reactView(<span>{link.label}</span>)

export const openContext = (ctx: Pick<Context, 'get'>) => (record: ContextRecord) => ctx.get(contextChips)?.open(record)
