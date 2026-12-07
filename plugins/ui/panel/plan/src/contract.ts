import type { Subject } from '@sand/ui-shell/contract'
import { service, type Dispose } from 'drydock'

export interface TasksSection {
  id: string
  order: number
  shows(subject: Subject): boolean
  render(subject: () => Subject): HTMLElement
}

export interface TasksPanel {
  section(section: TasksSection): Dispose
}

export const tasksPanel = service<TasksPanel>('tasksPanel')
