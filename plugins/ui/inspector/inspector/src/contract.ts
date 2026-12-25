import { request, type, wireEvent } from '@sand/host-hub/contract'
import type { Subject } from '@sand/ui-shell/contract'
import type { ThreadUsage } from '@sand/usage/contract'
import { service, type Dispose } from 'drydock'
import type { ReactNode } from 'react'

export interface InspectorRow {
  id: string
  group: string
  order: number
  shows(subject: Subject): boolean
  render(subject: () => Subject): ReactNode
}

export interface InspectorEditor {
  id: string
  shows(subject: Subject): boolean
  render(subject: () => Subject, done: () => void): ReactNode
}

export type ActivitySummary = (subject: Subject) => string

export interface Inspector {
  row(row: InspectorRow): Dispose
  editor(editor: InspectorEditor): Dispose
  activitySummary(source: ActivitySummary): Dispose
}

export const inspector = service<Inspector>('inspector')

export const editorIds = ['vscode', 'cursor', 'zed', 'files', 'terminal'] as const

export type EditorId = (typeof editorIds)[number]

export interface Editor {
  id: EditorId
  label: string
}

export const editorsList = request('editors.list', {
  input: z => z.object({}),
  output: type<Editor[]>(),
})

export const editorOpen = request('editor.open', {
  input: z => z.object({ cwd: z.string().min(1), editor: z.enum(editorIds) }),
  output: type<void>(),
})

export const usageThread = request('usage.thread', {
  input: z => z.object({ session: z.string(), root: z.string().optional(), watch: z.string().min(1).optional() }),
  output: type<ThreadUsage>(),
  callers: 'any',
})

export const usageThreadLeave = request('usage.thread.leave', {
  input: z => z.object({ session: z.string(), watch: z.string().min(1) }),
  output: type<void>(),
})

export const usageThreadDirty = wireEvent<string>('usage.thread.dirty')
export const usageThreadChange = wireEvent<ThreadUsage>('usage.thread.change')
