import type { RemovedFolder, SavedFolder, SavedFolderList } from '@sand/folders/contract'

function placesOf(folders: Record<string, string>, device: string) {
  const local = folders[device]
  const others = Object.entries(folders)
    .filter(([pc]) => pc !== device)
    .map(([pc, path]) => `on ${pc} in ${path}`)
  return [local ? `in ${local}` : 'no folder on this PC', ...others]
}

function folderLine(folder: SavedFolder, device?: string) {
  const places = device
    ? placesOf(folder.folders, device)
    : Object.entries(folder.folders).map(([pc, path]) => `${pc}: ${path}`)
  const flags = [folder.pinned && 'pinned', folder.archived && 'archived'].filter(Boolean)
  const details = [...places, ...flags].join(', ')
  return `${folder.id} "${folder.name}": ${details || 'no paths'}`
}

function foldersText({ device, folders }: SavedFolderList) {
  if (!folders.length) return 'No saved folders.'
  return folders.map(folder => `- ${folderLine(folder, device)}`).join('\n')
}

function removedText(result: SavedFolder | RemovedFolder) {
  if ('removed' in result) return `Removed folder ${result.id}.`
  return `Forgot that path; folder ${folderLine(result)}`
}

export { folderLine, foldersText, removedText }
