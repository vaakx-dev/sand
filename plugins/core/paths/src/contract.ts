import type { Cli } from '@sand/config/contract'
import { service } from 'drydock'

export interface Paths {
  home: string
  user?: Cli['user']
  projectFolder(cwd: string, project?: string | null): string
}

export const paths = service<Paths>('paths')
