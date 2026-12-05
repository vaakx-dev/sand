import type { DeviceRecord, JoinTicket } from '@sand/devices-contract'
import { isRecord } from '@sand/util'

const isDevice = (value: unknown): value is DeviceRecord =>
  isRecord(value) && typeof value.id === 'string' && typeof value.kind === 'string' && typeof value.name === 'string' && Array.isArray(value.keys)

export const deviceOf = (body: unknown) => (isRecord(body) && isDevice(body.device) ? body.device : undefined)

export const reasonOf = <R extends string>(body: unknown, reasons: readonly R[]): R | undefined =>
  isRecord(body) && reasons.includes(body.reason as R) ? (body.reason as R) : undefined

export const isJoinTicket = (body: unknown): body is JoinTicket =>
  isRecord(body) && typeof body.id === 'string' && typeof body.code === 'string' && typeof body.expires === 'number' && Array.isArray(body.approve)

export const phaseOf = (body: unknown) => (isRecord(body) && typeof body.phase === 'string' ? body.phase : undefined)
