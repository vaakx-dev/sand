import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { BuildChange, BuildInfo } from '@sand/util/release'
import { service } from 'drydock'

export type UpdateChannel = 'release' | 'nightly' | 'dev'

export const DEFAULT_UPDATE_CHANNEL: UpdateChannel = 'release'

export interface AndroidRelease {
  url: string
  sha256?: string
  versionCode: number
}

export interface ReleaseInfo {
  channel: UpdateChannel
  tag: string
  name: string
  publishedAt: number
  notesUrl: string
  build: BuildInfo
  changes?: BuildChange[]
  android?: AndroidRelease
}

export type UpdatePhase = 'idle' | 'downloading' | 'installing' | 'switching' | 'waiting' | 'restarting' | 'failed'

export interface UpdateState {
  installed: boolean
  channel: UpdateChannel
  current?: BuildInfo
  latest?: ReleaseInfo
  available: boolean
  later: boolean
  checking: boolean
  checkedAt?: number
  checkError?: string
  phase: UpdatePhase
  error?: string
  notices: HomeNotice[]
  running?: number
}

export interface HomeNotice {
  id: string
  title: string
  summary: string
  details: string
}

export interface AddonTarget {
  addons?: Record<string, string>
  catalog?: string
}

export interface StagedAddons {
  place(): Promise<string[]>
  drop(): Promise<void>
}

export interface BuildAddons {
  stage(target: AddonTarget): Promise<StagedAddons>
}

export interface PcRepairResult {
  device: string
  build: string
  ok: boolean
  error?: string
}

const channel = schema(z => z.enum(['release', 'nightly', 'dev'] satisfies UpdateChannel[]))
const build = schema(z => z.string().min(1))
const onPc = schema(z => z.object({ pc: z.string().min(1).optional() }))
const buildId = /^[0-9a-f]{6,64}$/
const sha256Hex = /^[0-9a-f]{64}$/i
const heardRelease = schema(z =>
  z.object({
    tag: z.string().min(1),
    name: z.string().min(1),
    publishedAt: z.number(),
    build: z.object({
      id: z.string().regex(buildId),
      time: z.number(),
      commit: z.string().optional(),
      hash: z.string(),
      modules: z.string(),
      links: z.record(z.string(), z.string()),
      bun: z.string(),
      addons: z.record(z.string(), z.string()).optional(),
      committedAt: z.number().optional(),
      changes: z.array(z.object({ commit: z.string(), type: z.string(), scope: z.string().optional(), summary: z.string() })).optional(),
    }),
    bundle: z.object({
      size: z.number().int().nonnegative(),
      sha256: z.string().regex(sha256Hex).optional(),
    }),
    catalog: z.boolean().optional(),
    android: z.object({ sha256: z.string().regex(sha256Hex).optional() }).optional(),
  }),
)

export const updatesState = request('updates.state', { input: onPc, output: type<UpdateState>(), callers: 'any' })
export const updatesCheck = request('updates.check', { input: onPc, output: type<UpdateState>(), callers: 'any' })
export const updatesLater = request('updates.later', { input: onPc, output: type<UpdateState>(), callers: 'any' })
export const updatesApply = request('updates.apply', { input: z => onPc(z).extend({ build: build(z) }), output: type<UpdateState>(), callers: 'any' })
export const updatesHeard = request('updates.heard', {
  input: z => z.object({ channel: channel(z), build: build(z), release: heardRelease(z).optional() }),
  output: type<UpdateState>(),
  callers: 'pc',
})
export const updatesChannel = request('updates.channel', { input: z => onPc(z).extend({ channel: channel(z) }), output: type<UpdateState>(), callers: 'any' })
export const updatesRepair = request('updates.repair', { input: z => z.object({}), output: type<UpdateState & { target: BuildInfo }>(), callers: 'pc' })
export const updatesDismiss = request('updates.dismiss', { input: z => onPc(z).extend({ id: z.string().min(1) }), output: type<UpdateState>(), callers: 'any' })
export const pcRepair = request('pc.repair', { input: z => z.object({ device: z.string().min(1), resume: z.boolean().optional() }), output: type<PcRepairResult>() })

export const updatesChange = wireEvent<UpdateState>('updates.change')
export const helloUpdates = helloField<UpdateState>('updates')

export const buildAddons = service<BuildAddons>('buildAddons')
