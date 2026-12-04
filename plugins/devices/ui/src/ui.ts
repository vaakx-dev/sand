import type { Kit } from '@sand/ui-kit/contract'
import type { Data } from './data'
import type { QrSize } from './shared/qr'
import type { UiContext } from './inject'
import type { Toasts } from '@sand/toasts/contract'

export type AddStep = 'list' | 'phone' | 'install' | 'link'

export interface Openers {
  details(pc: string): void
  why(pc: string): void
  add(step?: AddStep): void
  agent(): void
  command(install: string): void
  prefetch: { sheet(): void; why(): void }
}

export interface Ui {
  ctx: UiContext
  kit: Kit
  data: Data
  toasts: Toasts
  open: Openers
  qr(text: string, size?: QrSize): HTMLElement
  device(): string
  several(): boolean
}
