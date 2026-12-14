import { folderAdd, folderList, folderRemove } from '@sand/folders/contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { folderLine, foldersText, removedText } from './text'

type FolderInput = z.output<typeof folderInput>

const ACTIONS = ['list', 'add', 'remove'] as const
const READ_ACTIONS = new Set<FolderInput['action']>(['list'])

const group: McpGroup = {
  name: 'folders',
  label: 'Folders',
  summary: 'list, add, and remove saved folders across PCs',
}

const folderInput = z.object({
  action: z.enum(ACTIONS).describe('The folder operation to perform'),
  id: z.string().min(1).optional().describe('Saved folder id (required for remove)'),
  folder: z.string().trim().min(1).optional().describe('Folder path to add, created if missing; omit for an empty folder in the default root'),
  name: z.string().trim().min(1).max(80).optional().describe('Display name for the folder (default: folder basename)'),
  git: z.boolean().optional().describe('Initialize a git repo in the folder if not already one'),
  copyOf: z.string().min(1).optional().describe('Existing saved folder id that this path is another copy of'),
  pc: z.string().min(1).optional().describe('Target PC name (default: this PC)'),
})

function required<Value>(value: Value | undefined, field: string): Value {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

function resolveFolder(folder: string | undefined, pc: string | undefined, here: string | undefined) {
  if (!folder || pc || !here || isAbsolute(folder) || folder.startsWith('~')) return folder
  return resolve(here, folder)
}

async function runFolder(input: FolderInput, { call, here }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return foldersText(await call(folderList, {}))
    case 'add': {
      const added = await call(folderAdd, {
        ...(input.name && { name: input.name }),
        ...(input.folder && { folder: resolveFolder(input.folder, input.pc, here) }),
        ...(input.pc && { pc: input.pc }),
        ...(input.git !== undefined && { git: input.git }),
        ...(input.copyOf && { copyOf: input.copyOf }),
      })
      return `Added folder ${folderLine(added)}`
    }
    case 'remove': {
      const id = required(input.id, 'id')
      return removedText(await call(folderRemove, { id, ...(input.pc && { pc: input.pc }) }))
    }
  }
}

const folderTool: McpTool<typeof folderInput> = {
  name: 'folder',
  description: 'List, add, or remove saved folders.',
  input: folderInput,
  parts: [
    { feature: 'git', fields: ['git'] },
    { feature: 'pcs', fields: ['copyOf', 'pc'] },
  ],
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: group.name,
  run: runFolder,
}

const offerFolderTools = (tools: McpTools) => joinDisposers(tools.group(group), tools.register(folderTool))

export { folderTool, offerFolderTools }
