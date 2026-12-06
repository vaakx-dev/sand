import type {
  FolderAddInput,
  FolderRemoveInput,
  FolderRootInput,
  FolderUpdateInput,
  RemovedFolder,
  SavedFolder,
  SavedFolderList,
  SavedFolders,
} from '@sand/folders/contract'
import { basename, join, resolve, sep } from 'node:path'

interface TestFolder {
  id?: string
  name?: string
  path?: string
  folders?: Record<string, string>
  icon?: string | null
  pinned?: boolean
  archived?: boolean
}

const TEST_DEVICE = 'test'

function cloneFolder(folder: SavedFolder): SavedFolder {
  return { ...folder, folders: { ...folder.folders } }
}

function normalizeFolder(input: TestFolder, index: number): SavedFolder {
  const id = input.id ?? `folder-${index + 1}`
  const folders: Record<string, string> = {}
  for (const [device, folderPath] of Object.entries(input.folders ?? {})) {
    folders[device] = resolve(folderPath)
  }
  if (input.path !== undefined) folders[TEST_DEVICE] = resolve(input.path)
  const firstPath = input.path ?? Object.values(folders)[0]
  const name = input.name ?? (firstPath ? basename(resolve(firstPath)) : id)
  return {
    id,
    name,
    folders,
    ...(input.icon !== undefined ? { icon: input.icon } : {}),
    ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
    ...(input.archived !== undefined ? { archived: input.archived } : {}),
  }
}

class FolderStore implements SavedFolders {
  private readonly items = new Map<string, SavedFolder>()
  private currentRoot: string
  private sequence: number

  constructor(
    private readonly home: string,
    initial: TestFolder[],
  ) {
    this.currentRoot = join(home, 'folders')
    this.sequence = initial.length
    for (const [index, entry] of initial.entries()) {
      const folder = normalizeFolder(entry, index)
      this.items.set(folder.id, folder)
    }
  }

  list(): SavedFolderList {
    return {
      device: TEST_DEVICE,
      home: this.home,
      sep,
      root: this.currentRoot,
      folders: [...this.items.values()].map(cloneFolder),
    }
  }

  get(id: string): SavedFolder | undefined {
    const found = this.items.get(id)
    return found ? cloneFolder(found) : undefined
  }

  async add(input: FolderAddInput): Promise<SavedFolder> {
    const device = input.pc ?? TEST_DEVICE
    if (input.copyOf) {
      const existing = this.require(input.copyOf)
      const folderPath = input.folder ? resolve(input.folder) : join(this.currentRoot, existing.name)
      const updated: SavedFolder = { ...existing, folders: { ...existing.folders, [device]: folderPath } }
      this.items.set(updated.id, updated)
      return cloneFolder(updated)
    }
    const id = this.nextId()
    const name = input.name ?? (input.folder ? basename(resolve(input.folder)) : id)
    const folderPath = input.folder ? resolve(input.folder) : join(this.currentRoot, name)
    const created: SavedFolder = {
      id,
      name,
      folders: { [device]: folderPath },
      ...(input.icon !== undefined ? { icon: input.icon } : {}),
    }
    this.items.set(id, created)
    return cloneFolder(created)
  }

  async update(input: FolderUpdateInput): Promise<SavedFolder> {
    const existing = this.require(input.id)
    const folders = input.folders
      ? Object.fromEntries(Object.entries(input.folders).map(([device, folderPath]) => [device, resolve(folderPath)]))
      : existing.folders
    const updated: SavedFolder = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      folders,
      ...(input.icon !== undefined ? { icon: input.icon } : {}),
      ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      ...(input.archived !== undefined ? { archived: input.archived } : {}),
    }
    this.items.set(updated.id, updated)
    return cloneFolder(updated)
  }

  async remove(input: FolderRemoveInput): Promise<SavedFolder | RemovedFolder> {
    const existing = this.require(input.id)
    if (input.pc) {
      const remaining = Object.fromEntries(Object.entries(existing.folders).filter(([device]) => device !== input.pc))
      if (Object.keys(remaining).length > 0) {
        const updated: SavedFolder = { ...existing, folders: remaining }
        this.items.set(updated.id, updated)
        return cloneFolder(updated)
      }
    }
    this.items.delete(input.id)
    return { id: input.id, removed: true }
  }

  async root(input?: FolderRootInput): Promise<{ root: string }> {
    if (input?.folder) this.currentRoot = resolve(input.folder)
    return { root: this.currentRoot }
  }

  private nextId(): string {
    this.sequence += 1
    let candidate = `folder-${this.sequence}`
    while (this.items.has(candidate)) {
      this.sequence += 1
      candidate = `folder-${this.sequence}`
    }
    return candidate
  }

  private require(id: string): SavedFolder {
    const found = this.items.get(id)
    if (!found) throw new Error(`Saved folder "${id}" not found`)
    return found
  }
}

function foldersStub(home: string, initial: TestFolder[] = []): SavedFolders {
  return new FolderStore(home, initial)
}

export { foldersStub, type TestFolder }
