import type { Subject } from '@sand/ui-shell/contract'
import { service, type Dispose } from 'drydock'

export interface InspectorRow {
  id: string
  group: string
  order: number
  shows(subject: Subject): boolean
  render(subject: () => Subject): HTMLElement
}

export interface InspectorEditor {
  id: string
  shows(subject: Subject): boolean
  render(subject: () => Subject, done: () => void): HTMLElement
}

export type RunningCount = (subject: Subject) => number

export interface Inspector {
  row(row: InspectorRow): Dispose
  editor(editor: InspectorEditor): Dispose
  runningCount(source: RunningCount): Dispose
}

export const inspector = service<Inspector>('inspector')
