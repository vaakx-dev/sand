import type {
  FolderAddInput,
  FolderRemoveInput,
  FolderRootInput,
  FolderUpdateInput,
  RemovedFolder,
  SavedFolder,
  SavedFolderList,
} from '@sand/folders/contract'

interface FolderPlace {
  device: string
  home: string
  sep: string
  root: string
}

interface FolderLocation {
  device: string
  path: string
}

interface ClientSavedFolders {
  known(): boolean
  list(): SavedFolder[]
  active(): SavedFolder[]
  archived(): SavedFolder[]
  get(id: string): SavedFolder | undefined
  device(pc?: string): SavedFolderList | undefined
  place(device?: string): FolderPlace
  locations(folder: SavedFolder): FolderLocation[]
  add(input: FolderAddInput, pc?: string): Promise<SavedFolder>
  update(input: FolderUpdateInput, pc?: string): Promise<SavedFolder>
  remove(input: FolderRemoveInput, pc?: string): Promise<SavedFolder | RemovedFolder>
  setRoot(input: FolderRootInput, pc?: string): Promise<{ root: string }>
  refresh(pc?: string): Promise<SavedFolderList | undefined>
}

export type { ClientSavedFolders, FolderLocation, FolderPlace }
