import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { projectCreate, projectRemove, projectRoot, projectRows, projectUpdate } from '@sand/project/contract'
import { createdText, projectLine, projectsText, removedText } from './text'

const group: McpGroup = { name: 'projects', label: 'Projects', summary: 'list, add, create, rename, pin, archive and remove projects, and set where new ones go' }

const project = z.string().describe('The project id, from project_list')
const pc = z.string().min(1).optional()

const listInput = z.object({})

const createInput = z.object({
  folder: z
    .string()
    .min(1)
    .optional()
    .describe('The folder to add, created if missing; leave it out for an empty project in the projects folder'),
  name: z.string().min(1).optional().describe("The project's name (default: the folder's name)"),
  git: z.boolean().optional().describe("Start a git repo in the folder unless it's in one already"),
  copyOf: z.string().min(1).optional().describe('A project id this folder is another copy of, like a clone on another PC'),
  pc: pc.describe('Another of your PCs to add it on, by name; folder is then a full path on that PC (default: this PC)'),
})

const updateInput = z.object({
  project,
  name: z.string().min(1).optional().describe('Rename it'),
  pinned: z.boolean().optional().describe('Pin it first in project lists, or unpin it'),
  archived: z.boolean().optional().describe('Archive it out of project lists, or unarchive it'),
  icon: z
    .object({
      shape: z.number().int().positive().optional().describe('A shape number from 1 up (default: the first shape)'),
      hue: z.number().min(0).lt(360).optional().describe('A colour hue in degrees, such as 0 red, 120 green or 240 blue'),
    })
    .nullable()
    .optional()
    .describe('Its drawn icon, or null for the default'),
})

const removeInput = z.object({
  project,
  pc: pc.describe('Only forget its folder on this PC, by name; the project stays on the others'),
})

const rootInput = z.object({
  folder: z.string().min(1).optional().describe('A full path to put new projects in from now on; leave it out to read the current one'),
  pc: pc.describe('Another of your PCs, by name (default: this PC)'),
})

const folderOf = (folder: string | undefined, here: string | undefined) => (folder && here && !isAbsolute(folder) && !folder.startsWith('~') ? resolve(here, folder) : folder)

export const projectTools: McpTool[] = [
  {
    name: 'project_list',
    description:
      "List sand's projects with their folders and git remotes. Hand work in one to a subagent with its project.",
    input: listInput,
    parts: [{ feature: 'pcs', description: 'Includes folders on your other PCs.' }],
    access: 'read',
    group: group.name,
    run: async (_, { call }) => projectsText(await call(projectRows, {})),
  } satisfies McpTool<typeof listInput>,
  {
    name: 'project_create',
    description:
      'Add a folder as a project, or create an empty one.',
    input: createInput,
    parts: [
      { feature: 'git', fields: ['git'] },
      {
        feature: 'pcs',
        fields: ['copyOf', 'pc'],
        description: 'If it has the same remote as another project and is a copy of it, remove this one and add it again with copyOf.',
      },
    ],
    access: 'operate',
    group: group.name,
    run: async ({ folder, ...input }, { call, here }) => createdText(await call(projectCreate, { ...input, folder: input.pc ? folder : folderOf(folder, here) })),
  } satisfies McpTool<typeof createInput>,
  {
    name: 'project_update',
    description: 'Rename, pin or archive a project, or change its icon',
    input: updateInput,
    access: 'operate',
    group: group.name,
    run: async (input, { call }) => `Updated project ${projectLine(await call(projectUpdate, input))}`,
  } satisfies McpTool<typeof updateInput>,
  {
    name: 'project_remove',
    description: 'Remove a project from sand; its folders and files stay.',
    input: removeInput,
    parts: [{ feature: 'pcs', fields: ['pc'] }],
    access: 'operate',
    group: group.name,
    run: async (input, { call }) => removedText(await call(projectRemove, input)),
  } satisfies McpTool<typeof removeInput>,
  {
    name: 'project_root',
    description: 'Read or change the folder where new empty projects go.',
    input: rootInput,
    parts: [{ feature: 'pcs', fields: ['pc'] }],
    access: 'operate',
    group: group.name,
    run: async ({ folder, ...input }, { call, here }) => {
      const { root } = await call(projectRoot, { ...input, folder: input.pc ? folder : folderOf(folder, here) })
      return `New projects go in ${root}.`
    },
  } satisfies McpTool<typeof rootInput>,
]

export const offerProjectTools = (found: McpTools) => joinDisposers(found.group(group), ...projectTools.map(tool => found.register(tool)))
