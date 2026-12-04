import type { SettingsItem } from '@sand/settings/contract'

const groupsItem: SettingsItem = { id: 'tool-groups', label: 'Tool groups', keywords: ['always', 'on demand', 'off', 'find_tools', 'load'] }

const toolItems = [groupsItem]

export { groupsItem, toolItems }
