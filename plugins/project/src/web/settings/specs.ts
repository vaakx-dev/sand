import type { SavedFolder } from '@sand/folders/contract'
import type { MenuSpec } from '@sand/ui-kit/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { tildeHome } from '@sand/util'
import type { FolderLocation } from '@sand/web-client/contract'
import type { ProjectsContext } from '../context'
import { folderEntries, openAt, removeLocationEntries, startable, type ActionEntry } from './actions'

function quietly(work: () => void | Promise<unknown>) {
  return () => (async () => work())().catch(() => {})
}

function fromEntries(entries: ActionEntry[], group: string): MenuAction[] {
  return entries
    .filter(entry => !entry.disabled)
    .map(entry => ({ id: `${group}:${entry.label}`, group, label: entry.label, icon: entry.icon, run: quietly(entry.run) }))
}

function folderSpec(ctx: ProjectsContext, folder: SavedFolder): MenuSpec {
  return {
    title: folder.name,
    actions: [
      ...fromEntries(folderEntries(ctx, folder), 'folder'),
      ...fromEntries(removeLocationEntries(ctx, folder), 'locations'),
      {
        id: 'delete',
        group: 'danger',
        label: 'Remove saved folder',
        icon: 'trash',
        danger: true,
        confirm: `Remove ${folder.name} from Saved Folders? The files on disk stay.`,
        run: async () => {
          await ctx.savedFolders.remove({ id: folder.id })
        },
      },
    ],
  }
}

function locationSpec(ctx: ProjectsContext, folder: SavedFolder, location: FolderLocation): MenuSpec {
  const openHere: MenuAction[] = startable(ctx, location)
    ? [{ id: 'new-thread', group: 'use', label: 'New thread here', icon: 'message', run: quietly(() => openAt(ctx, location)) }]
    : []
  return {
    title: ctx.pcs.name(location.device),
    subtitle: tildeHome(location.path),
    actions: [
      ...openHere,
      {
        id: 'remove-pc',
        group: 'manage',
        label: 'Remove from this PC',
        icon: 'x',
        run: quietly(() => ctx.savedFolders.remove({ id: folder.id, pc: location.device }, location.device)),
      },
      { id: 'copy-path', group: 'copy', label: 'Copy path', icon: 'copy', run: () => ctx.kit.copyText(location.path) },
    ],
  }
}

export { folderSpec, locationSpec }
