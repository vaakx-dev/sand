import {
  efforts,
  type Effort,
  type EffortLevel,
  type ModelInfo,
  type Selection,
  type SessionSettings,
  type SettingsPatch,
  type SourceInfo,
  type Speed,
} from '@sand/accounts/contract'
import type { Session } from '@sand/chats/contract'
import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { event, service } from 'drydock'

export type { Selection, SessionSettings, SettingsPatch }

export const modelSource = (model: string) => model.slice(0, Math.max(model.indexOf('/'), 0))

export type SettingSource = 'session' | 'default' | 'model'

export interface EffectiveSettings {
  model?: string
  effort?: Effort
  speed: Speed
  supportsEffort: boolean
  supportsFast: boolean
  chosen: SessionSettings
  source: { model: SettingSource; effort?: SettingSource; speed: SettingSource }
}

export interface SettingsState {
  current: EffectiveSettings
  next?: EffectiveSettings
}

export const roles = ['lead', 'builder', 'finder'] as const

export type Role = (typeof roles)[number]

export const subagentPurposes = ['worker', 'reviewer'] as const
export type SubagentPurpose = (typeof subagentPurposes)[number]

export const uses = ['default', 'subagent', 'reviewer', 'text'] as const

export type Use = (typeof uses)[number]

export type Picks = Partial<Record<Use, SessionSettings>>

export interface ModelPicks {
  shown: Picks
  chosen: Picks
}

export interface ModelSettings {
  effective(session?: Session): EffectiveSettings
  resolve(settings: SessionSettings, use: Use): EffectiveSettings
  select(session: Session): Selection | undefined
  state(session?: Session): SettingsState
  pick(use: Use): SessionSettings
  change(session: Session, patch: SettingsPatch): void
  match(asked: Asked & { purpose?: SubagentPurpose }, near?: string): SettingsPatch
}

export type Asked = { [K in keyof SessionSettings]?: (K extends 'speed' ? Speed : string) | null }

export type ModelRow = Pick<ModelInfo, 'id' | 'label' | 'provider' | 'efforts' | 'defaultEffort' | 'context' | 'fast'> & { current?: true }

export interface ModelsUpdate {
  models: ModelInfo[]
  sources: SourceInfo[]
  efforts: EffortLevel[]
  picks: ModelPicks
}

export const modelSettings = service<ModelSettings>('modelSettings')

export const modelSettingsChange = event<(session: Session) => void>('modelSettings.change')

export const settingsChange = wireEvent<[session: string, state: SettingsState]>('settings.change')
export const modelsChange = wireEvent<ModelsUpdate>('models.change')

export const helloModels = helloField<ModelInfo[]>('models')
export const helloSources = helloField<SourceInfo[]>('sources')
export const helloPicks = helloField<ModelPicks>('picks')
export const helloEfforts = helloField<EffortLevel[]>('efforts')

const effort = schema(z => z.enum(efforts))
const speed = schema(z => z.enum(['normal', 'fast']))
export const sessionSettings = schema(z => z.object({ model: z.string().optional(), effort: effort(z).optional(), speed: speed(z).optional() }))

export const settingsGet = request('settings.get', {
  input: z => z.object({ session: z.string().optional(), settings: sessionSettings(z).optional() }),
  output: type<SettingsState>(),
  place: 'thread',
})
export const pickSet = request('pick.set', {
  input: z => z.object({ use: z.enum(uses), model: z.string().min(1).nullish(), effort: z.string().min(1).nullish(), speed: speed(z).nullish() }),
  output: type<ModelPicks>(),
  callers: 'any',
  place: 'thread',
})
export const modelsList = request('models.list', {
  input: z => z.object({ thread: z.string().optional() }),
  output: type<ModelRow[]>(),
  callers: 'any',
  place: 'thread',
})
