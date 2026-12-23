import { agentCreate, type AgentRole } from '@sand/agents/contract'
import { startSand } from '@sand/harness'
import { context } from '@sand/prompt/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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

test('only the first nonempty global file applies, independently of the role and project', async () => {
  const home = tempDir('sand-global-')
  const user = tempDir('sand-user-')
  const repo = tempDir('sand-project-')
  const env = { CODEX_HOME: join(user, 'custom-codex'), CLAUDE_CONFIG_DIR: join(user, 'custom-claude') }
  const instructions = createInstructions(dummyTools, { home, user: { home: user, env }, projectFolder: () => repo })
  const files = [
    [home, 'AGENTS.md', 'GLOBAL_SAND_ONLY'],
    [user, '.agents/AGENTS.md', 'FALLBACK_AGENTS_ONLY'],
    [env.CODEX_HOME, 'AGENTS.md', 'FALLBACK_CODEX_ONLY'],
    [env.CLAUDE_CONFIG_DIR, 'CLAUDE.md', 'FALLBACK_CLAUDE_ONLY'],
    [user, '.gemini/GEMINI.md', 'FALLBACK_GEMINI_ONLY'],
  ] as const
  writeText(home, 'SUBAGENTS.md', 'ROLE_ONLY')
  writeText(repo, 'AGENTS.md', 'REPO_SCOPED_ONLY')
  const markers = async () => (await instructions.project(repo, null, 'sub')).match(/[A-Z_]+_ONLY/g)
  expect(await markers()).toEqual(['ROLE_ONLY', 'REPO_SCOPED_ONLY'])
  for (const [dir, file, marker] of [...files].reverse()) {
    writeText(dir, file, marker)
    expect(await markers()).toEqual([marker, 'ROLE_ONLY', 'REPO_SCOPED_ONLY'])
  }
  for (const [dir, file, marker] of files) {
    expect(await markers()).toEqual([marker, 'ROLE_ONLY', 'REPO_SCOPED_ONLY'])
    writeText(dir, file, '  \n')
  }
  expect(await markers()).toEqual(['ROLE_ONLY', 'REPO_SCOPED_ONLY'])
})

test('a fallback directory used as the workspace cannot supply a second global file', async () => {
  const home = tempDir('sand-global-')
  const user = tempDir('sand-user-')
  const repo = join(user, '.claude')
  writeText(home, 'AGENTS.md', 'GLOBAL_SAND_ONLY')
  writeText(repo, 'CLAUDE.md', 'FALLBACK_CLAUDE_ONLY')
  writeText(repo, 'AGENTS.md', 'REPO_SCOPED_ONLY')
  const instructions = createInstructions(dummyTools, { home, user: { home: user, env: {} }, projectFolder: () => repo })
  expect((await instructions.project(repo)).match(/[A-Z_]+_ONLY/g)).toEqual(['GLOBAL_SAND_ONLY', 'REPO_SCOPED_ONLY'])
})

test('global and project headings each contain only distinct files across symlinks', async () => {
  const home = tempDir('sand-global-')
  const repo = tempDir('sand-project-')
  writeText(home, 'AGENTS.md', 'GLOBAL_SAND_ONLY')
  writeText(repo, 'AGENTS.md', 'REPO_SCOPED_ONLY')
  symlinkSync(join(repo, 'AGENTS.md'), join(repo, 'CLAUDE.md'), 'file')
  mkdirSync(join(repo, '.sand'))
  symlinkSync(join(home, 'AGENTS.md'), join(repo, '.sand/AGENTS.md'), 'file')
  const instructions = createInstructions(dummyTools, { home, projectFolder: () => repo })
  expect(await instructions.project(repo)).toBe('# Global instructions\n\n## AGENTS.md\n\nGLOBAL_SAND_ONLY\n\n# Project instructions\n\n## AGENTS.md\n\nREPO_SCOPED_ONLY')
})

test('loads AGENTS.md for all roles and only the matching role instruction file', async () => {
  const home = tempDir('sand-prompt-home-')
  const repo = tempDir('sand-prompt-repo-')

  writeText(repo, 'AGENTS.md', 'Shared repo rules.')
  writeText(repo, 'BOTS.md', 'Bot-only rules.')
  writeText(repo, '.sand/BOTS.md', 'Sand bot rules.')
  writeText(repo, 'THREADS.md', 'Thread-only rules.')
  writeText(repo, 'SUBAGENTS.md', 'Subagent-only rules.')

  const instructions = createInstructions(dummyTools, {
    home,
    projectFolder: () => repo,
  })

  const cases: Array<{ role: AgentRole; expected: string[]; excluded: string[] }> = [
    {
      role: 'bot',
      expected: ['Shared repo rules.', 'Bot-only rules.', 'Sand bot rules.'],
      excluded: ['Thread-only rules.', 'Subagent-only rules.'],
    },
    {
      role: 'thread',
      expected: ['Shared repo rules.', 'Thread-only rules.'],
      excluded: ['Bot-only rules.', 'Sand bot rules.', 'Subagent-only rules.'],
    },
    {
      role: 'sub',
      expected: ['Shared repo rules.', 'Subagent-only rules.'],
      excluded: ['Bot-only rules.', 'Sand bot rules.', 'Thread-only rules.'],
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
  writeText(home, 'BOTS.md', 'Global bots.')
  writeText(home, 'THREADS.md', 'Global threads.')
  writeText(repo, 'AGENTS.md', 'Root agents.')
  writeText(repo, 'BOTS.md', 'Root bots.')
  writeText(join(repo, 'packages'), 'BOTS.md', 'Packages bots.')
  writeText(nested, 'AGENTS.md', 'Nested agents.')
  writeText(nested, 'BOTS.md', 'Nested bots.')
  writeText(nested, '.sand/BOTS.md', '   \n  ')

  const instructions = createInstructions(dummyTools, {
    home,
    projectFolder: () => repo,
  })

  const out = await instructions.project(nested, null, 'bot')
  const order = ['Global agents.', 'Global bots.', 'Root agents.', 'Root bots.', 'Packages bots.', 'Nested agents.', 'Nested bots.']
  let cursor = -1
  for (const marker of order) {
    const idx = out.indexOf(marker)
    expect(idx).toBeGreaterThan(cursor)
    cursor = idx
  }
  expect(out).not.toContain('Global threads.')
  expect(out).not.toContain('## .sand/BOTS.md')

  const sameDir = createInstructions(dummyTools, {
    home,
    projectFolder: () => home,
  })
  const deduped = await sameDir.project(home, null, 'bot')
  expect(deduped.split('Global bots.').length - 1).toBe(1)
  expect(deduped.split('Global agents.').length - 1).toBe(1)
})

test('the system prompt keeps a distinct project with or without global instructions', async () => {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }])
  try {
    const session = sand.chat('fake/m')
    const system = () => sand.app.get(context)!.system(session, 'fake/m')
    writeText(sand.home, 'CLAUDE.md', 'REPO_SCOPED_ONLY')
    const projectOnly = await system()
    expect(projectOnly).not.toContain('# Global instructions')
    expect(projectOnly).toContain('# Project instructions\n\n## CLAUDE.md\n\nREPO_SCOPED_ONLY')
    writeText(sand.userHome, '.claude/CLAUDE.md', 'FALLBACK_CLAUDE_ONLY')
    writeText(sand.userHome, '.gemini/GEMINI.md', 'FALLBACK_GEMINI_ONLY')
    expect((await system()).match(/[A-Z_]+_ONLY/g)).toEqual(['FALLBACK_CLAUDE_ONLY', 'REPO_SCOPED_ONLY'])
    writeText(sand.userHome, '.agents/AGENTS.md', 'FALLBACK_AGENTS_ONLY')
    expect((await system()).match(/[A-Z_]+_ONLY/g)).toEqual(['FALLBACK_AGENTS_ONLY', 'REPO_SCOPED_ONLY'])
  } finally {
    await sand.stop()
  }
})

test('system prompt injects role-specific instruction files for each registered agent role', async () => {
  const workspace = tempDir('sand-prompt-e2e-')
  writeText(workspace, 'AGENTS.md', 'Workspace shared rule.')
  writeText(workspace, 'BOTS.md', 'Workspace bot rule.')
  writeText(workspace, 'THREADS.md', 'Workspace thread rule.')
  writeText(workspace, 'SUBAGENTS.md', 'Workspace subagent rule.')

  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], {
    plugins: ['core/agents'],
  })
  try {
    writeText(sand.home, 'AGENTS.md', 'GLOBAL_SAND_ONLY')
    writeText(sand.userHome, '.agents/AGENTS.md', 'FALLBACK_AGENTS_ONLY')
    const promptBuilder = sand.app.get(context)!
    const bot = await sand.ask(agentCreate, { role: 'bot', name: 'Fleet', cwd: workspace })
    const thread = await sand.ask(agentCreate, { role: 'thread', name: 'Scratch', cwd: workspace })
    const sub = await sand.ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Audit', cwd: workspace })

    const botSystem = await promptBuilder.system(sand.sessions.require(bot.id), 'fake/m')
    expect(botSystem).toContain('Workspace shared rule.')
    expect(botSystem).toContain('Workspace bot rule.')
    expect(botSystem).not.toContain('Workspace thread rule.')
    expect(botSystem).not.toContain('Workspace subagent rule.')

    const threadSystem = await promptBuilder.system(sand.sessions.require(thread.id), 'fake/m')
    expect(threadSystem).toContain('Workspace shared rule.')
    expect(threadSystem).toContain('Workspace thread rule.')
    expect(threadSystem).not.toContain('Workspace bot rule.')
    expect(threadSystem).not.toContain('Workspace subagent rule.')

    const subSystem = await promptBuilder.system(sand.sessions.require(sub.id), 'fake/m')
    for (const system of [botSystem, threadSystem, subSystem]) {
      expect(system.match(/[A-Z_]+_ONLY/g)).toEqual(['GLOBAL_SAND_ONLY'])
      expect(system).toContain('# Project instructions\n\n## AGENTS.md\n\nWorkspace shared rule.')
    }
    expect(subSystem).toContain('Workspace shared rule.')
    expect(subSystem).toContain('Workspace subagent rule.')
    expect(subSystem).not.toContain('Workspace bot rule.')
    expect(subSystem).not.toContain('Workspace thread rule.')
  } finally {
    await sand.stop()
  }
})
