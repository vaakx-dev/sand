import type { AgentRole } from '@sand/agents/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Paths } from '@sand/paths/contract'
import type { Tools } from '@sand/tools/contract'
import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'

interface InstructionFile {
  source: string
  text: string
}

interface Instructions {
  environment(conversation: Conversation, model: string): string
  project(cwd: string, project?: string | null, role?: AgentRole, files?: InstructionFile[]): Promise<string>
  additional: string | undefined
}

const PROJECT_BASE_FILES = ['AGENTS.md', 'CLAUDE.md', '.sand/AGENTS.md']
const ROLE_FILES: Record<AgentRole, string> = {
  bot: 'BOTS.md',
  thread: 'THREADS.md',
  sub: 'SUBAGENTS.md',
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

function pathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

function dedupeKey(filePath: string): string {
  try {
    return pathKey(realpathSync(filePath))
  } catch {
    return pathKey(resolve(filePath))
  }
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

function globalFiles({ home, user }: Paths): string[] {
  const sand = resolve(home, 'AGENTS.md')
  if (!user) return [sand]
  return [
    sand,
    resolve(user.home, '.agents/AGENTS.md'),
    resolve(user.env.CODEX_HOME?.trim() || resolve(user.home, '.codex'), 'AGENTS.md'),
    resolve(user.env.CLAUDE_CONFIG_DIR?.trim() || resolve(user.home, '.claude'), 'CLAUDE.md'),
    resolve(user.home, '.gemini/GEMINI.md'),
  ]
}

function section(title: string, parts: string[]): string {
  return parts.length ? [`# ${title} instructions`, ...parts].join('\n\n') : ''
}

async function project(paths: Paths, root: string, cwd: string, role?: AgentRole, files?: InstructionFile[]): Promise<string> {
  const seen = new Set<string>()
  const read = async (path: string, heading: string, source: string) => {
    if (seen.has(pathKey(path))) return ''
    const file = Bun.file(path)
    if (!(await file.exists())) return ''
    const key = dedupeKey(path)
    if (seen.has(key)) return ''
    seen.add(key)
    const contents = await file.text()
    const text = contents.trim()
    if (!text) return ''
    files?.push({ source, text: contents })
    return `## ${heading}\n\n${text}`
  }

  const global: string[] = []
  const bases = globalFiles(paths)
  for (const path of bases) {
    const base = await read(path, basename(path), `Global ${basename(path)}`)
    if (!base) continue
    global.push(base)
    break
  }
  for (const path of bases) seen.add(pathKey(path))
  for (const name of roleFileNames(role, 'global')) {
    const rules = await read(resolve(paths.home, name), name, `Global ${name}`)
    if (rules) global.push(rules)
  }
  const local: string[] = []
  const names = [...PROJECT_BASE_FILES, ...roleFileNames(role, 'project')]
  for (const [depth, dir] of ancestorsBetween(root, cwd).entries()) {
    for (const name of names) {
      const rules = await read(resolve(dir, name), name, `Project (level ${depth + 1}) ${name}`)
      if (rules) local.push(rules)
    }
  }
  return [section('Global', global), section('Project', local)].filter(Boolean).join('\n\n')
}

function createInstructions(tools: Tools, paths: Paths, additional?: string): Instructions {
  return {
    environment: (conversation, model) => environment(conversation.cwd, tools.notes(conversation), model),
    project: (cwd, projectName, role, files) => project(paths, paths.projectFolder(cwd, projectName), cwd, role, files),
    additional,
  }
}

export { createInstructions, type InstructionFile, type Instructions }
