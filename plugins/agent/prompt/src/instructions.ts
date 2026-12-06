import type { Conversation } from '@sand/engine/contract'
import type { Paths } from '@sand/paths/contract'
import type { Tools } from '@sand/tools/contract'
import { join } from 'node:path'

interface Instructions {
  environment(conversation: Conversation, model: string): string
  project(cwd: string, project?: string | null): Promise<string>
  additional: string | undefined
}

const PROJECT_FILES = ['AGENTS.md', 'CLAUDE.md', '.sand/AGENTS.md']

function environment(cwd: string, notes: string[], model: string): string {
  return [
    '# Environment\n',
    `- Model: ${model}`,
    `- Working directory: ${cwd}`,
    `- Platform: ${process.platform}`,
    ...notes.map(note => `- ${note}`),
  ].join('\n')
}

async function projectFile(root: string, name: string): Promise<string | undefined> {
  const file = Bun.file(join(root, name))
  return (await file.exists()) ? `## ${name}\n\n${(await file.text()).trim()}` : undefined
}

async function project(root: string): Promise<string> {
  const found = await Promise.all(PROJECT_FILES.map(name => projectFile(root, name)))
  return found.filter(Boolean).join('\n\n')
}

function createInstructions(tools: Tools, paths: Paths, additional?: string): Instructions {
  return {
    environment: (conversation, model) => environment(conversation.cwd, tools.notes(conversation), model),
    project: (cwd, projectName) => project(paths.projectFolder(cwd, projectName)),
    additional,
  }
}

export { createInstructions, type Instructions }
