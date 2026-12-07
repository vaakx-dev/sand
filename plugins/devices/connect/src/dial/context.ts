import type { PcIdentity, ResumeStore, Route, Signer, Transport } from '@sand/devices-contract'
import type { ExpectedPc } from '@sand/devices-identity'
import type { hello, InputOf } from '@sand/host-hub/contract'
import type { LinkListener } from '../link/link'

export interface DialContext {
  signer: Signer
  expected(): ExpectedPc
  transportOf(route: Route): Transport
  greeting(): InputOf<typeof hello> | Promise<InputOf<typeof hello>>
  identified(identity: PcIdentity): void
  listener: LinkListener
  resume: ResumeStore
}

export interface DialRun {
  signal: AbortSignal
  greeting?(route: Route): void
}
