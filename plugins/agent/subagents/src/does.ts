import type { Role } from '@sand/model/contract'

const doings = ['find', 'build'] as const

type Does = (typeof doings)[number]

const DOES_ROLES: Record<Does, Role> = { find: 'finder', build: 'builder' }

function roleOf(inherited: Role | undefined, requested: Does | undefined, defined: Does | undefined): Role {
  if (inherited === 'finder') return 'finder'
  if (defined === 'find') return 'finder'
  if (requested === 'find') return 'finder'
  return DOES_ROLES[requested ?? defined ?? 'build']
}

export { DOES_ROLES, doings, roleOf }
export type { Does }
