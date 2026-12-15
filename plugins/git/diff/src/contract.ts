import type { FileKind } from '@sand/git/contract'
import { request, schema, type } from '@sand/host-hub/contract'
import type { Derive, ReactiveValue, Sig } from '@sand/reactive'
import { service } from 'drydock'
import type { ReactNode } from 'react'

export type DiffScope =
  | { kind: 'all'; base?: string }
  | { kind: 'uncommitted' }
  | { kind: 'since'; commit: string }
  | { kind: 'commit'; commit: string }
  | { kind: 'range'; from: string; to: string }

export interface DiffFile {
  path: string
  from?: string
  kind: FileKind
  add: number
  del: number
  binary?: boolean
}

export interface DiffList {
  scope: DiffScope
  base?: string
  baseLabel?: string
  files: DiffFile[]
  total: number
  add: number
  del: number
  truncated?: boolean
}

export interface DiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  header: string
  lines: string[]
}

export interface DiffPatch {
  path: string
  from?: string
  hunks: DiffHunk[]
  binary?: boolean
  tooLarge?: boolean
}

const scope = schema(z => z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all'), base: z.string().optional() }),
  z.object({ kind: z.literal('uncommitted') }),
  z.object({ kind: z.literal('since'), commit: z.string() }),
  z.object({ kind: z.literal('commit'), commit: z.string() }),
  z.object({ kind: z.literal('range'), from: z.string(), to: z.string() }),
]))

export const gitDiff = request('git.diff', { input: z => z.object({ cwd: z.string(), scope: scope(z) }), output: type<DiffList>(), place: 'thread' })

export const gitPatch = request('git.patch', {
  input: z => z.object({ cwd: z.string(), scope: scope(z), path: z.string(), from: z.string().optional() }),
  output: type<DiffPatch>(),
  place: 'thread',
})

export interface PatchInput {
  cwd: string
  scope: DiffScope
  path: string
  from?: string
}

export interface GitDiffs {
  list(cwd: string, scope: DiffScope): Promise<DiffList>
  patch(input: PatchInput): Promise<DiffPatch>
}

export const gitDiffs = service<GitDiffs>('gitDiffs')

export type FileChangeKind = FileKind

export interface DiffMark {
  start: number
  end: number
}

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx' | 'gap' | 'empty'
  text: string
  old?: number
  new?: number
  marks?: DiffMark[]
}

export type DiffSide = 'old' | 'new'

export interface DiffRange {
  path: string
  start: number
  end: number
  side: DiffSide
  lines: DiffLine[]
}

export interface DiffSelection {
  range: Derive<DiffRange | undefined>
  settled: Derive<DiffRange | undefined>
  clear(path?: string): void
}

export type DiffNote = () => ReactNode

export interface DiffFileOptions {
  split: boolean | ReactiveValue<boolean>
  selection?: DiffSelection
  decorate?(line: DiffLine): DiffNote | null
}

export interface DiffHeadFile {
  path: string
  from?: string
  kind: FileChangeKind
  add: number
  del: number
}

export interface DiffHeadOptions {
  open: Sig<boolean>
  tags?: ReactNode
  actions?: ReactNode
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
  stale(paths?: Iterable<string>): void
  reset(): void
}

export interface DiffSectionFile extends DiffHeadFile, PatchFile {}

export interface DiffSectionOptions<F extends DiffSectionFile> {
  patches: PatchStore<F>
  open: Sig<boolean>
  tags?: ReactNode
  actions?: ReactNode
  body(patch: DiffPatch): ReactNode
}

export interface DiffLayout {
  split: Derive<boolean>
  measure(element: HTMLElement): () => void
  splitButton(): ReactNode
}

export interface DiffView {
  selection(): DiffSelection
  head(file: () => DiffHeadFile, options: DiffHeadOptions): ReactNode
  file(patch: DiffPatch, options: DiffFileOptions): ReactNode
  lines(patch: DiffPatch): DiffLine[]
  patches<F extends PatchFile>(load: (file: F) => Promise<DiffPatch>, loaded?: (path: string) => void): PatchStore<F>
  section<F extends DiffSectionFile>(file: Sig<F>, options: DiffSectionOptions<F>): ReactNode
  layout(): DiffLayout
}

export const diffView = service<DiffView>('diffView')
