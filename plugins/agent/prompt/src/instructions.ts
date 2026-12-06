import { join } from 'node:path'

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

async function projectInstructions(root: string): Promise<string> {
  const found = await Promise.all(PROJECT_FILES.map(name => projectFile(root, name)))
  return found.filter(Boolean).join('\n\n')
}

export { environment, projectInstructions }
