import type { AgentRole } from '@sand/agents/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Paths } from '@sand/paths/contract'
import type { Tools } from '@sand/tools/contract'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

interface Instructions {
  environment(conversation: Conversation, model: string): string
  project(cwd: string, project?: string | null, role?: AgentRole): Promise<string>
  additional: string | undefined
}

interface InstructionCandidate {
  path: string
  heading: string
}

const GLOBAL_BASE_FILES = ['AGENTS.md']
const PROJECT_BASE_FILES = ['AGENTS.md', 'CLAUDE.md', '.sand/AGENTS.md']
const ROLE_FILES: Record<AgentRole, string> = {
  bot: 'BOTS.md',
  project: 'PROJECTS.md',
  thread: 'THREADS.md',
  sub: 'SUBAGENTS.md',
  internal: 'INTERNAL.md',
}

function environment(cwd: string, notes: string[], model: string): string {
  return [
    '# Environment\n',
    `- Model: ${model}`,
    `- Working directory: ${cwd}`,
    `- Platform: ${process.platform}`,
    ...notes.map(note => `- ${note}`),
  ].join('\n')
}

function dedupeKey(filePath: string): string {
  const normalized = resolve(filePath)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function ancestorsBetween(root: string, cwd: string): string[] {
  const resolvedRoot = resolve(root)
  const resolvedCwd = resolve(cwd)
  if (dedupeKey(resolvedRoot) === dedupeKey(resolvedCwd)) return [resolvedRoot]
  const rel = relative(resolvedRoot, resolvedCwd)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return [resolvedRoot, resolvedCwd]
  const chain: string[] = []
  let current = resolvedCwd
  while (dedupeKey(current) !== dedupeKey(resolvedRoot)) {
    chain.push(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  chain.push(resolvedRoot)
  return chain.reverse()
}

function roleFileNames(role: AgentRole | undefined, scope: 'global' | 'project'): string[] {
  const file = role ? ROLE_FILES[role] : undefined
  if (!file) return []
  return scope === 'project' ? [file, `.sand/${file}`] : [file]
}

function candidatesFor(home: string, root: string, cwd: string, role?: AgentRole): InstructionCandidate[] {
  const seen = new Set<string>()
  const list: InstructionCandidate[] = []

  const add = (dir: string, names: readonly string[]) => {
    for (const name of names) {
      const filePath = resolve(dir, name)
      const key = dedupeKey(filePath)
      if (seen.has(key)) continue
      seen.add(key)
      list.push({ path: filePath, heading: name })
    }
  }

  add(home, [...GLOBAL_BASE_FILES, ...roleFileNames(role, 'global')])
  const projectNames = [...PROJECT_BASE_FILES, ...roleFileNames(role, 'project')]
  for (const dir of ancestorsBetween(root, cwd)) {
    add(dir, projectNames)
  }
  return list
}

async function readSection({ path, heading }: InstructionCandidate): Promise<string | undefined> {
  const file = Bun.file(path)
  if (!(await file.exists())) return undefined
  const text = (await file.text()).trim()
  return text ? `## ${heading}\n\n${text}` : undefined
}

async function project(home: string, root: string, cwd: string, role?: AgentRole): Promise<string> {
  const candidates = candidatesFor(home, root, cwd, role)
  const found = await Promise.all(candidates.map(readSection))
  return found.filter(Boolean).join('\n\n')
}

function createInstructions(tools: Tools, paths: Paths, additional?: string): Instructions {
  return {
    environment: (conversation, model) => environment(conversation.cwd, tools.notes(conversation), model),
    project: (cwd, projectName, role) => project(paths.home, paths.projectFolder(cwd, projectName), cwd, role),
    additional,
  }
}

export { createInstructions, type Instructions }
