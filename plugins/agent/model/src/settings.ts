import type { Session } from '@sand/chats/contract'
import type { SessionSettings, SettingsPatch, SubagentPurpose } from './contract'

export interface StoredSettings extends SessionSettings {
  preset?: SubagentPurpose
}

const keys = ['model', 'effort', 'speed', 'preset'] as const

export const clean = (settings: SettingsPatch): SessionSettings =>
  Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined && value !== null))

export const settingsOf = (session?: Session): StoredSettings =>
  (session?.latest('settings')?.data as StoredSettings | undefined) ?? {}

export const same = (a: StoredSettings, b: StoredSettings) => keys.every(key => a[key] === b[key])

export const writeSettings = (session: Session, next: StoredSettings) => {
  if (!same(settingsOf(session), next)) session.append('settings', next)
  return next
}
