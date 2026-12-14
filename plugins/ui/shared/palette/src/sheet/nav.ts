import type { Sig } from '@sand/reactive'
import type { PalettePage } from '../contract'

export interface PageMemory {
  text?: Sig<string>
  selected?: number
}

export interface PageNav {
  trail(): PalettePage[]
  push(page: PalettePage): void
  back(to?: number): void
  close(page?: PalettePage): void
  fail(error: unknown): void
  isTop(page: PalettePage): boolean
  hold(page: PalettePage): () => void
  memory(page: PalettePage): PageMemory
}
