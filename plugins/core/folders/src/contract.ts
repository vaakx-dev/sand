import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { service } from 'drydock'
import type { z } from 'zod'

interface SavedFolder {
  id: string
  name: string
  folders: Record<string, string>
  icon?: string | null
  pinned?: boolean
  archived?: boolean
}

interface SavedFolderList {
  device: string
  home: string
  sep: string
  root: string
  folders: SavedFolder[]
}

interface RemovedFolder {
  id: string
  removed: true
}

type FolderAddInput = z.output<ReturnType<typeof folderAddInput>>
type FolderUpdateInput = z.output<ReturnType<typeof folderUpdateInput>>
type FolderRemoveInput = z.output<ReturnType<typeof folderRemoveInput>>
type FolderRootInput = z.output<ReturnType<typeof folderRootInput>>

interface SavedFolders {
  list(): SavedFolderList
  get(id: string): SavedFolder | undefined
  add(input: FolderAddInput): Promise<SavedFolder>
  update(input: FolderUpdateInput): Promise<SavedFolder>
  remove(input: FolderRemoveInput): Promise<SavedFolder | RemovedFolder>
  root(input?: FolderRootInput): Promise<{ root: string }>
}

const folderAddInput = schema(z =>
  z.object({
    name: z.string().trim().min(1).max(80).optional(),
    folder: z.string().trim().min(1).optional(),
    pc: z.string().min(1).optional(),
    git: z.boolean().optional(),
    copyOf: z.string().min(1).optional(),
    icon: z.string().trim().min(1).nullable().optional(),
  }),
)

const folderUpdateInput = schema(z =>
  z.object({
    id: z.string().min(1),
    name: z.string().trim().min(1).max(80).optional(),
    folders: z.record(z.string().min(1), z.string().trim().min(1)).optional(),
    icon: z.string().trim().min(1).nullable().optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
  }),
)

const folderRemoveInput = schema(z =>
  z.object({
    id: z.string().min(1),
    pc: z.string().min(1).optional(),
  }),
)

const folderRootInput = schema(z =>
  z.object({
    folder: z.string().trim().min(1).optional(),
    pc: z.string().min(1).optional(),
  }),
)

const folderList = request('folder.list', {
  input: z => z.object({}),
  output: type<SavedFolderList>(),
  callers: 'any',
})

const folderAdd = request('folder.add', {
  input: folderAddInput,
  output: type<SavedFolder>(),
  callers: 'any',
})

const folderUpdate = request('folder.update', {
  input: folderUpdateInput,
  output: type<SavedFolder>(),
  callers: 'any',
})

const folderRemove = request('folder.remove', {
  input: folderRemoveInput,
  output: type<SavedFolder | RemovedFolder>(),
  callers: 'any',
})

const folderRoot = request('folder.root', {
  input: folderRootInput,
  output: type<{ root: string }>(),
  callers: 'any',
})

const runtimeFolderList = request('folders.runtime.list', {
  input: z => z.object({}),
  output: type<SavedFolderList>(),
  callers: 'runtime',
})

const runtimeFolderAdd = request('folders.runtime.add', {
  input: folderAddInput,
  output: type<SavedFolder>(),
  callers: 'runtime',
})

const runtimeFolderUpdate = request('folders.runtime.update', {
  input: folderUpdateInput,
  output: type<SavedFolder>(),
  callers: 'runtime',
})

const runtimeFolderRemove = request('folders.runtime.remove', {
  input: folderRemoveInput,
  output: type<SavedFolder | RemovedFolder>(),
  callers: 'runtime',
})

const runtimeFolderRoot = request('folders.runtime.root', {
  input: folderRootInput,
  output: type<{ root: string }>(),
  callers: 'runtime',
})

const foldersChangeWire = wireEvent<SavedFolderList>('folders.change')
const helloFolders = helloField<SavedFolderList>('folders')

const savedFolders = service<SavedFolders>('savedFolders')

export {
  folderAdd,
  folderAddInput,
  folderList,
  folderRemove,
  folderRemoveInput,
  folderRoot,
  folderRootInput,
  folderUpdate,
  folderUpdateInput,
  foldersChangeWire,
  helloFolders,
  runtimeFolderAdd,
  runtimeFolderList,
  runtimeFolderRemove,
  runtimeFolderRoot,
  runtimeFolderUpdate,
  savedFolders,
  type FolderAddInput,
  type FolderRemoveInput,
  type FolderRootInput,
  type FolderUpdateInput,
  type RemovedFolder,
  type SavedFolder,
  type SavedFolderList,
  type SavedFolders,
}
