import type { ReactElement } from 'react'
import type { Derive } from '@sand/reactive'
import type { AddedProject } from '../../contract'

export interface Action {
  label: string
  busy?: string
  opens?: boolean
  run?(): Promise<AddedProject>
}

export interface Step {
  body: ReactElement
  action?: Derive<Action>
}
