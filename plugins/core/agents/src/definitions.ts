import type { Effort } from '@sand/accounts/contract'
import type { Paths } from '@sand/paths/contract'
import { errorMessage, parseFrontmatter } from '@sand/util'
import { scanFolder } from '@sand/util/fs'
import { watcher, type WatchedFolders } from '@sand/watch/contract'
import type { Context } from 'drydock'
import { basename, join } from 'node:path'

interface AgentDefinition {
  name: string
  description: string
  prompt?: string
  tools?: string[]
  model?: string
  effort?: Effort
  does?: 'find' | 'build'
}

type ResolveDefinitions = (cwd?: string, project?: string | null) => Promise<Map<string, AgentDefinition>>

const DOINGS = ['find', 'build'] as const
const EMPTY_DEFINITIONS: AgentDefinition[] = []

function parseList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === 'string')
    return value
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)
  return undefined
}

function parseEffort(value: unknown, efforts: Effort[]): Effort | undefined {
  if (value === undefined || value === null) return undefined
  const effort = efforts.find(known => known === value)
  if (!effort) throw new Error(`effort must be one of ${efforts.join(', ')}`)
  return effort
}

function parseDoes(value: unknown): 'find' | 'build' | undefined {
  if (value === undefined || value === null) return undefined
  const does = DOINGS.find(known => known === value)
  if (!does) throw new Error(`does must be one of ${DOINGS.join(', ')}`)
  return does
}

async function parseDefinition(path: string, efforts: Effort[]): Promise<AgentDefinition> {
  const { meta, body: prompt } = parseFrontmatter(await Bun.file(path).text())
  const effort = parseEffort(meta.effort, efforts)
  const does = parseDoes(meta.does)
  const tools = parseList(meta.tools)
  return {
    name: String(meta.name ?? basename(path, '.md')),
    description: String(meta.description ?? ''),
    ...(prompt && { prompt }),
    ...(tools && { tools }),
    ...(meta.model != null && { model: String(meta.model) }),
    ...(effort && { effort }),
    ...(does && { does }),
  }
}

async function parseOrReport(path: string, efforts: Effort[], report: (error: unknown) => void): Promise<AgentDefinition[]> {
  try {
    return [await parseDefinition(path, efforts)]
  } catch (error) {
    report(new Error(`${path}: ${errorMessage(error)}`))
    return []
  }
}

async function loadDefinitions(dir: string, efforts: Effort[], report: (error: unknown) => void): Promise<AgentDefinition[]> {
  const files = await scanFolder(dir, '*.md')
  const parsed = await Promise.all(files.map(file => parseOrReport(join(dir, file), efforts, report)))
  return parsed.flat()
}

function agentLayers(ctx: Context, paths: Paths, efforts: () => Effort[]): ResolveDefinitions {
  const report = (error: unknown) => ctx.report(error)
  const load = (dir: string) => loadDefinitions(dir, efforts(), report)
  const homeDir = join(paths.home, 'agents')
  let homeCache: WatchedFolders<AgentDefinition[]> | undefined
  let projectCache: WatchedFolders<AgentDefinition[]> | undefined

  ctx.watch(watcher, found => {
    if (!found) return undefined
    const home = found.folders(load, EMPTY_DEFINITIONS)
    const projects = found.folders(load, EMPTY_DEFINITIONS)
    homeCache = home
    projectCache = projects
    return () => {
      if (homeCache === home) homeCache = undefined
      if (projectCache === projects) projectCache = undefined
      home.close()
      projects.close()
    }
  })

  const readHome = () => (homeCache ? homeCache.get(homeDir) : load(homeDir))

  const readProject = (cwd?: string, project?: string | null) => {
    if (!cwd) return Promise.resolve(EMPTY_DEFINITIONS)
    const dir = join(paths.projectFolder(cwd, project), '.sand', 'agents')
    if (dir === homeDir) return Promise.resolve(EMPTY_DEFINITIONS)
    return projectCache ? projectCache.get(dir) : load(dir)
  }

  return async (cwd, project) => {
    const [own, scoped] = await Promise.all([readHome(), readProject(cwd, project)])
    return new Map([...own, ...scoped].map(definition => [definition.name, definition]))
  }
}

export { agentLayers, loadDefinitions }
export type { AgentDefinition, ResolveDefinitions }
