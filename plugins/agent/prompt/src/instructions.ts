import { join } from 'node:path'

const projectFiles = ['AGENTS.md', 'CLAUDE.md', '.sand/AGENTS.md']

const environment = (cwd: string, notes: string[], model: string) =>
  [
    '# Environment\n',
    `- Model: ${model}`,
    `- Working directory: ${cwd}`,
    `- Platform: ${process.platform}`,
    ...notes.map(note => `- ${note}`),
  ].join('\n')

const projectFile = async (root: string, name: string) => {
  const file = Bun.file(join(root, name))
  return (await file.exists()) ? `## ${name}\n\n${(await file.text()).trim()}` : undefined
}

const projectInstructions = async (root: string) => {
  const found = await Promise.all(projectFiles.map(name => projectFile(root, name)))
  return found.filter(Boolean).join('\n\n')
}

export { environment, projectInstructions }
