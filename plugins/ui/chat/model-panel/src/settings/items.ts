import { type Use, uses } from '@sand/model/contract'
import type { SettingsItem } from '@sand/settings/contract'

const USE_ITEMS: Record<Use, SettingsItem> = {
  default: { id: 'default-model', label: 'Default model', keywords: ['model', 'chats', 'bots'] },
  subagent: { id: 'subagent-model', label: 'Subagent model', keywords: ['subagents', 'agents'] },
  reviewer: { id: 'reviewer-model', label: 'Reviewer model', keywords: ['subagents', 'review'] },
  text: { id: 'text-model', label: 'Text model', keywords: ['titles', 'summaries', 'background'] },
}

const FAVOURITES_ITEM: SettingsItem = { id: 'favourites', label: 'Favourite models', keywords: ['star', 'starred', 'favorites'] }

const SOURCES_ITEM: SettingsItem = { id: 'model-accounts', label: 'Models in the picker', keywords: ['accounts', 'providers', 'hide', 'show', 'new models'] }

const modelItems = [...uses.map(use => USE_ITEMS[use]), FAVOURITES_ITEM, SOURCES_ITEM]

export { FAVOURITES_ITEM, modelItems, SOURCES_ITEM, USE_ITEMS }
