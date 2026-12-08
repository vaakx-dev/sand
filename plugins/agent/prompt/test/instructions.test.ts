import { agentCreate, type AgentRole } from '@sand/agents/contract'
import { startSand } from '@sand/harness'
import { context } from '@sand/prompt/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInstructions } from '../src/instructions'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeText(dir: string, rel: string, content: string): void {
  const full = join(dir, rel)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, content, 'utf8')
}

const dummyTools = { notes: () => [] } as unknown as Parameters<typeof createInstructions>[0]

test('loads AGENTS.md for all roles and only the matching role instruction file', async () => {
  const home = tempDir('sand-prompt-home-')
  const repo = tempDir('sand-prompt-repo-')

  writeText(repo, 'AGENTS.md', 'Shared repo rules.')
  writeText(repo, 'BOTS.md', 'Bot-only rules.')
  writeText(repo, '.sand/BOTS.md', 'Sand bot rules.')
  writeText(repo, 'PROJECTS.md', 'Project-only rules.')
  writeText(repo, 'THREADS.md', 'Thread-only rules.')
  writeText(repo, 'SUBAGENTS.md', 'Subagent-only rules.')
  writeText(repo, 'INTERNAL.md', 'Internal-only rules.')

  const instructions = createInstructions(dummyTools, {
    home,
    projectFolder: () => repo,
  })

  const cases: Array<{ role: AgentRole; expected: string[]; excluded: string[] }> = [
    {
      role: 'bot',
      expected: ['Shared repo rules.', 'Bot-only rules.', 'Sand bot rules.'],
      excluded: ['Project-only rules.', 'Thread-only rules.', 'Subagent-only rules.', 'Internal-only rules.'],
    },
    {
      role: 'project',
      expected: ['Shared repo rules.', 'Project-only rules.'],
      excluded: ['Bot-only rules.', 'Sand bot rules.', 'Thread-only rules.', 'Subagent-only rules.', 'Internal-only rules.'],
    },
    {
      role: 'thread',
      expected: ['Shared repo rules.', 'Thread-only rules.'],
      excluded: ['Bot-only rules.', 'Project-only rules.', 'Subagent-only rules.', 'Internal-only rules.'],
    },
    {
      role: 'sub',
      expected: ['Shared repo rules.', 'Subagent-only rules.'],
      excluded: ['Bot-only rules.', 'Project-only rules.', 'Thread-only rules.', 'Internal-only rules.'],
    },
    {
      role: 'internal',
      expected: ['Shared repo rules.', 'Internal-only rules.'],
      excluded: ['Bot-only rules.', 'Project-only rules.', 'Thread-only rules.', 'Subagent-only rules.'],
    },
  ]

  for (const { role, expected, excluded } of cases) {
    const out = await instructions.project(repo, null, role)
    for (const line of expected) expect(out).toContain(line)
    for (const line of excluded) expect(out).not.toContain(line)
  }
})

test('loads global, repo root, and nested cwd role files in order without duplicates', async () => {
  const home = tempDir('sand-prompt-global-')
  const repo = tempDir('sand-prompt-walk-')
  const nested = join(repo, 'packages', 'engine')
  mkdirSync(nested, { recursive: true })

  writeText(home, 'AGENTS.md', 'Global agents.')
  writeText(home, 'PROJECTS.md', 'Global projects.')
  writeText(home, 'BOTS.md', 'Global bots.')
  writeText(repo, 'AGENTS.md', 'Root agents.')
  writeText(repo, 'PROJECTS.md', 'Root projects.')
  writeText(join(repo, 'packages'), 'PROJECTS.md', 'Packages projects.')
  writeText(nested, 'AGENTS.md', 'Nested agents.')
  writeText(nested, 'PROJECTS.md', 'Nested projects.')
  writeText(nested, '.sand/PROJECTS.md', '   \n  ')

  const instructions = createInstructions(dummyTools, {
    home,
    projectFolder: () => repo,
  })

  const out = await instructions.project(nested, null, 'project')
  const order = ['Global agents.', 'Global projects.', 'Root agents.', 'Root projects.', 'Packages projects.', 'Nested agents.', 'Nested projects.']
  let cursor = -1
  for (const marker of order) {
    const idx = out.indexOf(marker)
    expect(idx).toBeGreaterThan(cursor)
    cursor = idx
  }
  expect(out).not.toContain('Global bots.')
  expect(out).not.toContain('## .sand/PROJECTS.md')

  const sameDir = createInstructions(dummyTools, {
    home,
    projectFolder: () => home,
  })
  const deduped = await sameDir.project(home, null, 'project')
  expect(deduped.split('Global projects.').length - 1).toBe(1)
  expect(deduped.split('Global agents.').length - 1).toBe(1)
})

test('system prompt injects role-specific instruction files for each registered agent role', async () => {
  const workspace = tempDir('sand-prompt-e2e-')
  writeText(workspace, 'AGENTS.md', 'Workspace shared rule.')
  writeText(workspace, 'BOTS.md', 'Workspace bot rule.')
  writeText(workspace, 'PROJECTS.md', 'Workspace project rule.')
  writeText(workspace, 'THREADS.md', 'Workspace thread rule.')
  writeText(workspace, 'SUBAGENTS.md', 'Workspace subagent rule.')
  writeText(workspace, 'INTERNAL.md', 'Workspace internal rule.')

  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], {
    plugins: ['core/agents'],
  })
  try {
    const promptBuilder = sand.app.get(context)!
    const project = await sand.ask(agentCreate, { role: 'project', name: 'Atlas', cwd: workspace })
    const bot = await sand.ask(agentCreate, { role: 'bot', name: 'Fleet', cwd: workspace })
    const thread = await sand.ask(agentCreate, { role: 'thread', name: 'Scratch', cwd: workspace })
    const internal = await sand.ask(agentCreate, { role: 'internal', parent: project.id, name: 'Core', cwd: workspace })
    const sub = await sand.ask(agentCreate, { role: 'sub', parent: project.id, name: 'Audit', cwd: workspace })

    const projectSystem = await promptBuilder.system(sand.sessions.require(project.id), 'fake/m')
    expect(projectSystem).toContain('Workspace shared rule.')
    expect(projectSystem).toContain('Workspace project rule.')
    expect(projectSystem).not.toContain('Workspace bot rule.')
    expect(projectSystem).not.toContain('Workspace subagent rule.')

    const botSystem = await promptBuilder.system(sand.sessions.require(bot.id), 'fake/m')
    expect(botSystem).toContain('Workspace shared rule.')
    expect(botSystem).toContain('Workspace bot rule.')
    expect(botSystem).not.toContain('Workspace project rule.')

    const threadSystem = await promptBuilder.system(sand.sessions.require(thread.id), 'fake/m')
    expect(threadSystem).toContain('Workspace shared rule.')
    expect(threadSystem).toContain('Workspace thread rule.')
    expect(threadSystem).not.toContain('Workspace bot rule.')

    const subSystem = await promptBuilder.system(sand.sessions.require(sub.id), 'fake/m')
    expect(subSystem).toContain('Workspace shared rule.')
    expect(subSystem).toContain('Workspace subagent rule.')
    expect(subSystem).not.toContain('Workspace project rule.')

    const internalSystem = await promptBuilder.system(sand.sessions.require(internal.id), 'fake/m')
    expect(internalSystem).toContain('Workspace shared rule.')
    expect(internalSystem).toContain('Workspace internal rule.')
    expect(internalSystem).not.toContain('Workspace project rule.')
    expect(internalSystem).not.toContain('Workspace bot rule.')
    expect(internalSystem).not.toContain('Workspace thread rule.')
    expect(internalSystem).not.toContain('Workspace subagent rule.')
  } finally {
    await sand.stop()
  }
})
