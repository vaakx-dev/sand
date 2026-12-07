import { createPeerSync, type DeviceRecord, devicesSync, isPcUnavailable, type Peers, type Registry } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import type { Dispose } from 'drydock'

export const registrySync = (peers: Peers, registry: Registry): (() => Dispose)[] => {
  const report = (error: unknown, pc: string) => {
    if (!isPcUnavailable(error)) console.error(`couldn't share the device list with ${peers.get(pc)?.name ?? pc}: ${errorMessage(error)}`)
  }

  const exchange = async (linked: Peers, pc: string, records: DeviceRecord[]) => {
    const theirs = await linked.call(pc, devicesSync, { records })
    await registry.merge(theirs)
  }

  return [
    () => createPeerSync(peers, { sync: (linked, pc) => exchange(linked, pc, registry.all()), onError: report }),
    () =>
      registry.onChange(changed => {
        if (!changed.length) return
        for (const pc of peers.connected()) void exchange(peers, pc, changed).catch(error => report(error, pc))
      }),
  ]
}
