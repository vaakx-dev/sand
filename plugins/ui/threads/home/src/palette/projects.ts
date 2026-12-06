import { pcs } from '@sand/devices-contract'
import type { SavedFolder } from '@sand/folders/contract'
import { palette, type PaletteItem, type PaletteItemAction, type PalettePage } from '@sand/palette/contract'
import { picker } from '@sand/picker/contract'
import { oneLine } from '@sand/util'
import { quickProject } from '@sand/web-client/contract'
import type { Context } from 'drydock'
import type { Start, StartParts } from '../launch/start'
import { otherLocations, pcName, pcNames, places, type FolderLocation, type Place } from './places'

function severalPcs(ctx: Context) {
  return (ctx.get(pcs)?.list().length ?? 0) > 1
}

function awayDetail({ ctx, threads }: StartParts, place: Place) {
  const here = pcName(ctx, threads.device())
  const others = pcNames(ctx, place).filter(name => name !== here)
  if (!others.length) return `No copy on ${here}`
  return `No copy on ${here} · on ${others.join(', ')}`
}

function placeDetail(parts: StartParts, place: Place) {
  if (place.away) return awayDetail(parts, place)
  return severalPcs(parts.ctx) ? pcNames(parts.ctx, place).join(', ') : undefined
}

function pinAction({ folders }: StartParts, folder: SavedFolder): PaletteItemAction {
  return {
    label: folder.pinned ? 'Unpin' : 'Pin',
    icon: 'pin',
    returnAfter: true,
    run: () => void folders.update({ id: folder.id, pinned: !folder.pinned }),
  }
}

function archiveAction({ folders }: StartParts, folder: SavedFolder): PaletteItemAction {
  return {
    label: folder.archived ? 'Unarchive' : 'Archive',
    icon: folder.archived ? 'up' : 'archive',
    returnAfter: true,
    run: () => void folders.update({ id: folder.id, archived: !folder.archived }),
  }
}

function renameAction({ ctx, folders }: StartParts, folder: SavedFolder): PaletteItemAction {
  return {
    label: 'Rename…',
    icon: 'pencil',
    returnAfter: true,
    async run() {
      const name = oneLine((await ctx.get(picker)?.input('Rename folder', folder.name)) ?? '')
      if (name && name !== folder.name) await folders.update({ id: folder.id, name })
    },
  }
}

function startAction(parts: StartParts, start: Start, location: FolderLocation): PaletteItemAction {
  return {
    label: `Start on ${pcName(parts.ctx, location.device)}`,
    icon: parts.ctx.get(pcs)?.get(location.device)?.home === false ? 'monitor' : 'laptop',
    run: () => start(location.path, location.device),
  }
}

function actionsOf(parts: StartParts, start: Start, place: Place) {
  const { ctx, threads } = parts
  const { folder } = place
  const starts = otherLocations(ctx, folder, threads.device()).map(location => startAction(parts, start, location))
  const rename = ctx.get(picker) ? [renameAction(parts, folder)] : []
  return [...starts, ...rename, pinAction(parts, folder), archiveAction(parts, folder)]
}

function folderItem(parts: StartParts, start: Start, place: Place): PaletteItem {
  const { ctx } = parts
  const paths = Object.values(place.folder.folders).join(' ')
  return {
    id: `folder:${place.id}`,
    group: 'Saved folders',
    avatar: place.shown.name,
    avatarIcon: place.shown.icon,
    label: place.shown.name,
    detail: placeDetail(parts, place),
    ...(place.folder.archived && { meta: 'Archived' }),
    search: `${place.shown.name} ${paths} ${pcNames(ctx, place).join(' ')}`,
    actions: actionsOf(parts, start, place),
    run: () => start(place.path, place.device),
  }
}

function projectItems(parts: StartParts, start: Start) {
  return places(parts, parts.folders.active()).map(place => folderItem(parts, start, place))
}

function archivedItems(parts: StartParts, start: Start) {
  return places(parts, parts.folders.archived()).map(place => folderItem(parts, start, place))
}

function quickItem(parts: StartParts, start: Start): PaletteItem {
  return {
    id: 'no-folder',
    label: quickProject.name,
    avatar: quickProject.name,
    avatarIcon: quickProject.icon,
    search: 'no folder quick scratch',
    run: () => start('', parts.threads.device()),
  }
}

function projectPage(parts: StartParts, start: Start): PalettePage {
  return {
    id: 'new-thread',
    title: 'Choose a folder',
    placeholder: 'Search saved folders',
    browse: true,
    empty: query => `No folders match “${query.trim()}”`,
    items: query => [
      ...projectItems(parts, start).map(item => ({ ...item, group: undefined })),
      quickItem(parts, start),
      ...(parts.ctx.get(palette)?.items('new-thread', query) ?? []),
    ],
  }
}

export { archivedItems, projectItems, projectPage }
