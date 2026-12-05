import type { BotSettings } from '@sand/bots/contract'
import type { SettingsPatch } from '@sand/model/contract'
import { modelPicker } from '@sand/model-picker/contract'
import type { Parts } from '../parts'

export const UNSET_SETTINGS: BotSettings = { model: null, effort: null, speed: null }

const chosenOf = ({ model, effort, speed }: BotSettings) => ({ ...(model && { model }), ...(effort && { effort }), ...(speed && { speed }) })

export const modelField = (parts: Parts, settings: () => BotSettings, set: (patch: SettingsPatch) => void) => {
  const picker = parts.ctx.get(modelPicker)
  if (!picker) return null
  const button = picker.button({ shown: () => picker.resolve(chosenOf(settings())), set }, { label: 'Model' })
  return parts.ctx.kit.field({ label: 'Model' }, button)
}
