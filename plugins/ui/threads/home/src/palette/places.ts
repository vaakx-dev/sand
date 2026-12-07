import { pcs } from '@sand/devices-contract'
import type { SavedFolder } from '@sand/folders/contract'
import type { ProjectShown } from '@sand/web-client/contract'
import type { Context } from 'drydock'
import type { StartParts } from '../launch/start'

interface FolderLocation {
  device: string
  path: string
}

interface Place {
  id: string
  shown: ProjectShown
  path: string
  device: string
  folder: SavedFolder
  away?: boolean
}

function isOnline(ctx: Context, device: string) {
  return ctx.get(pcs)?.online(device) ?? true
}

function locationsOf(folder: SavedFolder): FolderLocation[] {
  return Object.entries(folder.folders).map(([device, path]) => ({ device, path }))
}

function otherLocations(ctx: Context, folder: SavedFolder, device: string): FolderLocation[] {
  return locationsOf(folder).filter(location => location.device !== device && isOnline(ctx, location.device))
}

function folderPlace({ ctx, projects }: StartParts, folder: SavedFolder, device: string): Place | undefined {
  const locations = locationsOf(folder)
  const here = locations.find(location => location.device === device)
  const location = here ?? locations.find(entry => isOnline(ctx, entry.device))
  if (!location) return undefined
  const shown = projects.shown({ path: location.path, device: location.device, project: folder.id })
  return {
    id: folder.id,
    shown: { name: folder.name || shown.name, ...(shown.icon && { icon: shown.icon }) },
    path: location.path,
    device: location.device,
    folder,
    away: !here,
  }
}

function currentFolderId({ threads, folders }: StartParts) {
  const current = threads.current()
  if (!current || current.info.kind === 'quick') return undefined
  const found = folders.list().find(folder => folder.folders[current.device] === current.info.cwd)
  return found?.id ?? current.info.project ?? undefined
}

function places(parts: StartParts, saved: SavedFolder[]): Place[] {
  const device = parts.threads.device()
  const here = currentFolderId(parts)
  return saved
    .flatMap(folder => folderPlace(parts, folder, device) ?? [])
    .sort(
      (first, second) =>
        Number(Boolean(second.folder.pinned)) - Number(Boolean(first.folder.pinned)) ||
        Number(second.id === here) - Number(first.id === here) ||
        Number(first.away ?? false) - Number(second.away ?? false) ||
        first.shown.name.localeCompare(second.shown.name),
    )
}

function awayPcName(ctx: Context, device: string) {
  const pc = ctx.get(pcs)?.get(device)
  return pc && !pc.home ? pc.name : undefined
}

function pcName(ctx: Context, device: string) {
  return ctx.get(pcs)?.name(device) ?? 'This PC'
}

function pcNames(ctx: Context, place: Place) {
  return [...new Set(locationsOf(place.folder).map(location => pcName(ctx, location.device)))]
}

export { awayPcName, otherLocations, pcName, pcNames, places, type FolderLocation, type Place }
