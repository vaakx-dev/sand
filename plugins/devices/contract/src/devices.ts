import { helloField, request, type, wireEvent } from '@sand/host-hub/contract'
import type { IdentityReply, Resume, TicketRefusal } from './http/identity'
import type { DeviceRecord, PcIdentity } from './records'
import { deviceRecordSchema, pcIconSchema } from './schemas'

export const devicesList = request('devices.list', { input: z => z.object({}), output: type<DeviceRecord[]>() })
export const devicesRename = request('devices.rename', {
  input: z => z.object({ device: z.string().min(1), name: z.string().trim().min(1) }),
  output: type<DeviceRecord>(),
  callers: 'any',
})
export const devicesIcon = request('devices.icon', {
  input: z => z.object({ device: z.string().min(1), icon: pcIconSchema(z) }),
  output: type<DeviceRecord>(),
})
export const devicesRemove = request('devices.remove', { input: z => z.object({ device: z.string().min(1) }), output: type<void>() })
export const devicesSync = request('devices.sync', {
  input: z => z.object({ records: z.array(deviceRecordSchema(z)) }),
  output: type<DeviceRecord[]>(),
  callers: 'pc',
})
export const devicesChange = wireEvent<DeviceRecord[]>('devices.change')

export interface DeviceSeen {
  device: string
  online: boolean
  at: number
}

export const devicesSeen = request('devices.seen', { input: z => z.object({}), output: type<DeviceSeen[]>() })

export const helloPc = helloField<PcIdentity>('pc')
export const helloDevice = helloField<DeviceRecord>('device')
export const helloDevices = helloField<DeviceRecord[]>('devices')
export const helloSession = helloField<string>('session')
export const helloResume = helloField<Resume>('resume')
export const helloProof = helloField<IdentityReply>('proof')
export const socketRefused = wireEvent<TicketRefusal>('socket.refused')
