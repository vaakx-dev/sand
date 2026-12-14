import { pcs, wire } from '@sand/devices-contract'
import type { Context } from 'drydock'

export const inject = { pcs, wire }

export type UiContext = Context<typeof inject>
