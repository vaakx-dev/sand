import type { SettingsItem } from '@sand/settings/contract'

const availableItem: SettingsItem = { id: 'available', label: 'Available add-ons', keywords: ['install', 'browse', 'get', 'catalog'] }

const coreItem: SettingsItem = { id: 'core', label: 'Core features', keywords: ['turn off', 'threads', 'phones', 'features'] }

const sourcesItem: SettingsItem = { id: 'sources', label: 'Add-on sources', keywords: ['github', 'repository', 'server', 'catalog', 'add source'] }

export { availableItem, coreItem, sourcesItem }
