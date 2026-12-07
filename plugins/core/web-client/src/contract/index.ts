import { event, service } from 'drydock'
import type { ClientAgents } from './agents'
import type { FileIndex, LimitsFeed, Models, SkillIndex } from './data'
import type { DeviceCache } from './device'
import type { ClientSavedFolders } from './folders'
import type { Outbox } from './outbox'
import type { Projects, ProjectShown } from './projects'
import type { Threads } from './threads'
import type { Turns } from './turns'

export * from './address'
export type * from './agents'
export type * from './data'
export type * from './device'
export type * from './folders'
export type * from './outbox'
export type * from './projects'
export type * from './threads'
export type * from './turns'

export const agents = service<ClientAgents>('agents')
export const savedFolders = service<ClientSavedFolders>('savedFolders')
export const threads = service<Threads>('threads')
export const turns = service<Turns>('turns')
export const models = service<Models>('models')
export const limits = service<LimitsFeed>('limits')
export const fileIndex = service<FileIndex>('fileIndex')
export const skillIndex = service<SkillIndex>('skillIndex')
export const projects = service<Projects>('projects')
export const quickProject: ProjectShown = { name: 'Quick thread', icon: { quick: true }, quick: true }

export const outbox = service<Outbox>('outbox')
export const deviceCache = service<DeviceCache>('deviceCache')

export const agentsChange = event<() => void>('agents.change')
export const savedFoldersChange = event<() => void>('savedFolders.change')
export const threadsChange = event<() => void>('threads.change')
export const threadChange = event<(id: string) => void>('thread.change')
export const threadSelect = event<(id: string | undefined) => void>('thread.select')
export const draftStarted = event<(draft: string, thread: string) => void>('draft.started')
export const modelsChange = event<() => void>('models.change')
export const limitsChange = event<() => void>('limits.change')
export const skillsChange = event<() => void>('skills.change')
export const projectsChange = event<() => void>('projects.change')
export const outboxChange = event<() => void>('outbox.change')
