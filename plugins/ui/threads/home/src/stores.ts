import {
  agentChangeWire,
  agentRemoveWire,
  agentsChangeWire,
  helloAgents,
  type AgentRole,
  type AgentSummary,
} from '@sand/agents/contract'
import { wire, wireHello } from '@sand/devices-contract'
import {
  folderUpdate,
  foldersChangeWire,
  helloFolders,
  type FolderUpdateInput,
  type SavedFolder,
  type SavedFolderList,
} from '@sand/folders/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'

type StoreContext = { wire: typeof wire }

function foldersStore(ctx: Context<StoreContext>, onChange: () => void) {
  let list: SavedFolderList | undefined

  const replace = (next: SavedFolderList | undefined) => {
    list = next
    onChange()
  }

  const upsert = (folder: SavedFolder) => {
    if (!list) return folder
    const folders = [...list.folders.filter(other => other.id !== folder.id), folder]
    list = { ...list, folders }
    onChange()
    return folder
  }

  const greeted = () => {
    const found = ctx.wire.hello(helloFolders)
    if (found) replace(found)
  }

  ctx.on(wireHello, greeted)
  if (ctx.wire.ready()) greeted()
  ctx.effect(() => ctx.wire.on(foldersChangeWire, replace))

  return {
    all: () => list?.folders ?? [],
    active: () => (list?.folders ?? []).filter(folder => !folder.archived),
    archived: () => (list?.folders ?? []).filter(folder => Boolean(folder.archived)),
    find: (id: string) => list?.folders.find(folder => folder.id === id),
    update: (input: FolderUpdateInput) => ctx.wire.call(folderUpdate, input).then(upsert),
  }
}

function rolesStore(ctx: Context<StoreContext>, onChange: () => void) {
  let roles = new Map<string, AgentRole>()

  const replace = (agents: AgentSummary[]) => {
    roles = new Map(agents.map(agent => [agent.id, agent.role]))
    onChange()
  }

  const keep = (agent: AgentSummary) => {
    if (roles.get(agent.id) === agent.role) return
    roles = new Map(roles)
    roles.set(agent.id, agent.role)
    onChange()
  }

  const drop = (id: string) => {
    if (!roles.has(id)) return
    roles = new Map(roles)
    roles.delete(id)
    onChange()
  }

  const greeted = () => replace(ctx.wire.hello(helloAgents) ?? [])

  ctx.on(wireHello, greeted)
  if (ctx.wire.ready()) greeted()
  ctx.effect(() =>
    joinDisposers(
      ctx.wire.on(agentsChangeWire, replace),
      ctx.wire.on(agentChangeWire, keep),
      ctx.wire.on(agentRemoveWire, drop),
    ),
  )

  return {
    map: (): ReadonlyMap<string, AgentRole> => roles,
    roleOf: (id: string) => roles.get(id),
  }
}

type FoldersStore = ReturnType<typeof foldersStore>
type RolesStore = ReturnType<typeof rolesStore>

export { foldersStore, rolesStore, type FoldersStore, type RolesStore }
