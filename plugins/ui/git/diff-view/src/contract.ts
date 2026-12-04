import type { DiffPatch } from '@sand/git-diff/contract'
import type { FileChangeKind } from '@sand/ui-kit/contract'
import type { Sig } from '@vaakx-dev/vrui'
import { service } from 'drydock'

export interface DiffHeadFile {
  path: string
  from?: string
  kind: FileChangeKind
  add: number
  del: number
}

export type PatchState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; patch: DiffPatch } | { kind: 'error'; message: string }

export interface PatchFile {
  path: string
  binary?: boolean
}

export interface PatchStore<F extends PatchFile> {
  state(file: F): Sig<PatchState>
  files(files: F[]): void
  seen(path: string, near: boolean): void
  retry(path: string): void
  stale(): void
}

export interface DiffSectionFile extends DiffHeadFile, PatchFile {}

export interface DiffSectionOptions<F extends DiffSectionFile> {
  patches: PatchStore<F>
  open: Sig<boolean>
  body(patch: DiffPatch): HTMLElement
}

export interface DiffView {
  file(patch: DiffPatch): HTMLElement
  patches<F extends PatchFile>(load: (file: F) => Promise<DiffPatch>): PatchStore<F>
  section<F extends DiffSectionFile>(file: Sig<F>, options: DiffSectionOptions<F>): HTMLElement
}

export const diffView = service<DiffView>('diffView')
