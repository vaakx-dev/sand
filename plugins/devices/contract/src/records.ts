import type { CallerKind } from '@sand/host-hub/contract'
import type { BuildInfo } from '@sand/util/release'
import type { z } from 'zod'
import type { devicePushSchema, deviceRecordSchema, pushTargetSchema } from './schemas'

export type DeviceKind = Exclude<CallerKind, 'cli' | 'runtime'>

export type JoinKind = Exclude<DeviceKind, 'agent'>

export type PushTarget = z.infer<ReturnType<typeof pushTargetSchema>>

export type PushKeys = PushTarget['keys']

export type DevicePush = z.infer<ReturnType<typeof devicePushSchema>>

export type WebPush = Exclude<DevicePush, { kind: 'app' }>

export type DeviceRecord = z.infer<ReturnType<typeof deviceRecordSchema>>

export type DeviceKey = DeviceRecord['keys'][number]

export interface NewDevice {
  kind: JoinKind
  name: string
  platform?: string
  publicKey: string
  origin?: string
}

export interface PcIdentity {
  id: string
  name: string
  platform: string
  publicKey: string
  build?: BuildInfo
}

export interface KeyPair {
  publicKey: string
  secretKey: string
}
