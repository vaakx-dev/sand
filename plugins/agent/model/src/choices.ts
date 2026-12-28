import { accountPool } from '@sand/account-pool/contract'
import { llm } from '@sand/accounts/contract'
import type { Session } from '@sand/chats/contract'
import { turns } from '@sand/engine/contract'
import { type EffectiveSettings, modelSettingsChange, modelSource, type Selection, type SettingsPatch, type SettingsState, type SubagentPurpose, type Use } from './contract'
import type { Context } from 'drydock'
import { resolve } from './effective'
import type { UsePicks } from './picks'
import { clean, same, settingsOf, type StoredSettings, writeSettings } from './settings'

const frozen = ({ effort: _, ...settings }: EffectiveSettings, { model, effort, speed }: Selection): EffectiveSettings => ({
  ...settings,
  model,
  ...(effort && { effort }),
  speed,
})

export const createChoices = (ctx: Context, picks: UsePicks) => {
  const pending = new Map<string, StoredSettings>()

  const resolved = ({ preset, ...settings }: StoredSettings, use: Use = 'default') => resolve(settings, preset ? {} : picks.pick(use), ctx.get(llm))

  const running = (session: Session) => ctx.get(turns)?.current(session)?.selection

  const effective = (session?: Session) => {
    const settings = resolved(settingsOf(session))
    const selection = session && running(session)
    return selection ? frozen(settings, selection) : settings
  }

  const own = (session: Session) => {
    const settings = settingsOf(session)
    const { model } = resolved(settings)
    if (model && !settings.model) writeSettings(session, { ...settings, model })
  }

  const select = (session: Session): Selection | undefined => {
    own(session)
    const { model, effort, speed } = resolved(settingsOf(session))
    return model ? { source: ctx.get(accountPool)?.source(session, model) ?? modelSource(model), model, ...(effort && { effort }), speed } : undefined
  }

  const change = (session: Session, patch: SettingsPatch, purpose?: SubagentPurpose) => {
    const defaults = purpose && patch.model === undefined ? picks.configured(purpose === 'worker' ? 'subagent' : purpose) : undefined
    if (!defaults && !Object.keys(patch).length) return
    const current = settingsOf(session)
    const active = running(session)
    const { preset, ...base } = (active && pending.get(session.id)) || current
    const next: StoredSettings = clean({ ...base, ...defaults, ...patch })
    if (defaults) next.preset = purpose
    else if (preset && next.model === base.model) next.preset = preset
    if (!active) {
      pending.delete(session.id)
      writeSettings(session, next)
      return
    }
    if (same(next, current)) pending.delete(session.id)
    else pending.set(session.id, next)
    ctx.emit(modelSettingsChange, session)
  }

  const settle = (session: Session) => {
    const next = pending.get(session.id)
    if (!next) return
    pending.delete(session.id)
    writeSettings(session, next)
  }

  const state = (session?: Session): SettingsState => {
    const next = session && pending.get(session.id)
    return { current: effective(session), ...(next && { next: resolved(next) }) }
  }

  return { effective, resolved, select, change, settle, state }
}

export type Choices = ReturnType<typeof createChoices>
