import type { SettingsItem } from '@sand/settings/contract'

const latestItem: SettingsItem = { id: 'latest', label: 'Check for updates', keywords: ['latest', 'version', 'release notes', 'update now'] }

const appItem: SettingsItem = { id: 'app', label: 'Android app', keywords: ['phone', 'apk', 'update app', 'install'] }

const pcsItem: SettingsItem = { id: 'pcs', label: 'PCs', keywords: ['devices', 'versions', 'update all'] }

const channelItem: SettingsItem = { id: 'channel', label: 'Release channel', keywords: ['updates from', 'stable', 'beta', 'nightly', 'dev', 'releases'] }

export { appItem, channelItem, latestItem, pcsItem }
