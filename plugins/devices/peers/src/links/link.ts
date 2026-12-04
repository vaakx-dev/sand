import { connect, directTransport, type ViaRelay, viaTransport } from '@sand/devices-connect'
import type { DeviceRecord, PcConnection, ResumeStore, Route, RouteStore, Signer, WakeSource } from '@sand/devices-contract'
import type { Hello, HelloTags, HelloValues, hello, InputOf } from '@sand/host-hub/contract'
import { helloSync } from '@sand/server/contract'
import { pinnedKey } from './seeds'

export interface HelloCache {
  greeting(): InputOf<typeof hello>
  take(reply: Hello): Hello
}

const mergeShared = (cached: HelloValues, reply: Hello): HelloValues => {
  if (!reply.tags) return reply.shared ?? cached
  const merged: HelloValues = {}
  for (const id of Object.keys(reply.tags)) {
    if (id in cached) merged[id] = cached[id]
  }
  if (reply.shared) Object.assign(merged, reply.shared)
  return merged
}

export const createHelloCache = (): HelloCache => {
  let since: string | null = null
  let known: string | undefined
  let tags: HelloTags = {}
  let shared: HelloValues = {}

  return {
    greeting: () => ({
      since,
      ...(known && { known, ...(Object.keys(tags).length > 0 && { tags: { ...tags } }) }),
    }),
    take(reply) {
      shared = mergeShared(shared, reply)
      tags = reply.tags ? { ...reply.tags } : {}
      known = reply.tag
      const sync = reply.fresh[helloSync.id]
      if (typeof sync === 'string') since = sync
      return Object.keys(shared).length > 0 ? { ...reply, shared } : reply
    },
  }
}

export interface PeerLink {
  record: DeviceRecord
  readonly key: string
  readonly connection: PcConnection
  hello(): Hello | undefined
  open(): boolean
}

export interface LinkSetup {
  signer: Signer
  wake: WakeSource
  store: RouteStore
  resume: ResumeStore
  relay(through: string): ViaRelay
  event(pc: string, name: string, payload: unknown): void
  opened(pc: string): void
  changed(pc: string): void
}

export const openPeerLink = (
  record: DeviceRecord,
  seeds: Route[],
  key: string,
  setup: LinkSetup,
  cache: HelloCache = createHelloCache(),
): PeerLink => {
  let connection: PcConnection | undefined
  let currentHello: Hello | undefined
  let open = false

  connection = connect({
    target: { id: record.id, name: record.name, publicKey: pinnedKey(record) },
    seeds,
    signer: setup.signer,
    transports: { direct: directTransport, via: through => viaTransport(setup.relay(through), record.id) },
    wake: setup.wake,
    store: setup.store,
    resume: setup.resume,
    secure: false,
    onPc: true,
    visible: () => true,
    greeting: cache.greeting,
    greeted(reply) {
      currentHello = cache.take(reply)
      const fresh = !open
      open = true
      setup.changed(record.id)
      if (fresh) setup.opened(record.id)
    },
    event: (name, payload) => setup.event(record.id, name, payload),
    changed() {
      if (open && connection?.status().phase !== 'connected') {
        open = false
        currentHello = undefined
      }
      setup.changed(record.id)
    },
  })

  return { record, key, connection, hello: () => currentHello, open: () => open }
}
