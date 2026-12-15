import type { Subject } from '@sand/ui-shell/contract'
import { service, type Dispose } from 'drydock'
import type { ReactNode } from 'react'

export interface PanelTab {
  id: string
  label: string
  icon: string
  order: number
  shows(subject: Subject): boolean
  head?(subject: () => Subject): ReactNode
  render(subject: () => Subject): ReactNode
}

export interface Panel {
  tab(tab: PanelTab): Dispose
  show(tab: string): void
  showing(tab: string, subject: Subject): boolean
}

export const panel = service<Panel>('panel')

export interface TasksSection {
  id: string
  order: number
  shows(subject: Subject): boolean
  render(subject: () => Subject): ReactNode
}

export interface TasksPanel {
  section(section: TasksSection): Dispose
}

export const tasksPanel = service<TasksPanel>('tasksPanel')
