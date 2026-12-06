import type { AgentSettings } from '@sand/agents/contract'
import type { SettingsPatch } from '@sand/model/contract'
import { modelPicker } from '@sand/model-picker/contract'
import type { Parts } from '../parts'

const UNSET_SETTINGS: AgentSettings = { model: null, effort: null, speed: null }

function chosenOf({ model, effort, speed }: AgentSettings) {
  return { ...(model && { model }), ...(effort && { effort }), ...(speed && { speed }) }
}

function modelField(parts: Parts, settings: () => AgentSettings, set: (patch: SettingsPatch) => void) {
  const picker = parts.ctx.get(modelPicker)
  if (!picker) return null
  const button = picker.button({ shown: () => picker.resolve(chosenOf(settings())), set }, { label: 'Model' })
  return parts.ctx.kit.field({ label: 'Model' }, button)
}

export { UNSET_SETTINGS, modelField }
