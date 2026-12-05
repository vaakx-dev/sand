import type { Health } from '@sand/memory/contract'
import { service } from 'drydock'

export interface ProjectMemoryPanel {
  render(project: string): HTMLElement
  health(project: string): Health | null | undefined
  toCheck(project: string): number
}

export const projectMemoryPanel = service<ProjectMemoryPanel>('projectMemoryPanel')
