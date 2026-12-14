import type { ToolCallBlock } from '@sand/chats/contract'
import type { Item } from '@sand/transcript/contract'
import { isRecord, plural } from '@sand/util'

type Kind =
  | 'read'
  | 'edit'
  | 'write'
  | 'search'
  | 'shell'
  | 'test'
  | 'build'
  | 'web'
  | 'web_fetch'
  | 'helper'
  | 'agent'
  | 'memory'
  | 'memory_search'
  | 'folder'
  | 'schedule'
  | 'job'
  | 'login'
  | 'calendar'
  | 'computer'
  | 'worktree'
  | 'dev_server'
  | 'pr_follow'
  | 'logbook'
  | 'account'
  | 'connection'
  | 'addon'
  | 'plugin'
  | 'pc'
  | 'update'
  | 'model'
  | 'skill'
  | 'page'

const KINDS: Record<string, Kind> = {
  read: 'read',
  outline: 'read',
  where: 'read',
  edit: 'edit',
  patch: 'edit',
  move: 'edit',
  delete: 'edit',
  write: 'write',
  grep: 'search',
  search: 'search',
  glob: 'search',
  find: 'search',
  shell: 'shell',
  run: 'shell',
  build: 'build',
  test: 'test',
  web: 'web',
  web_fetch: 'web_fetch',
  helper: 'helper',
  helpers: 'helper',
  ask: 'helper',
  agent: 'agent',
  memory: 'memory',
  memory_search: 'memory_search',
  folder: 'folder',
  schedule: 'schedule',
  job: 'job',
  login: 'login',
  login_manage: 'login',
  calendar: 'calendar',
  computer: 'computer',
  worktree: 'worktree',
  dev_server: 'dev_server',
  pr_follow: 'pr_follow',
  logbook: 'logbook',
  account: 'account',
  connection: 'connection',
  addon: 'addon',
  plugin: 'plugin',
  pc: 'pc',
  update: 'update',
  model: 'model',
  skill: 'skill',
  html: 'page',
}

const SHOWN = 3

const FILE_KINDS = new Set<Kind>(['read', 'edit', 'write'])

function times(count: number) {
  return count === 1 ? 'once' : `${count} times`
}

const PHRASES: Record<Kind, (count: number) => string> = {
  read: count => `read ${plural(count, 'file')}`,
  edit: count => `edited ${plural(count, 'file')}`,
  write: count => `wrote ${plural(count, 'file')}`,
  search: count => `searched ${times(count)}`,
  shell: count => `ran ${plural(count, 'command')}`,
  test: () => 'ran tests',
  build: () => 'built',
  web: count => `searched the web ${times(count)}`,
  web_fetch: count => `fetched ${plural(count, 'page')}`,
  helper: count => `asked ${plural(count, 'helper')}`,
  agent: count => `used ${plural(count, 'agent')}`,
  memory: () => 'updated memory',
  memory_search: () => 'searched memory',
  folder: () => 'checked folders',
  schedule: () => 'updated schedules',
  job: count => `checked ${plural(count, 'job')}`,
  login: count => `used ${plural(count, 'login')}`,
  calendar: () => 'checked calendar',
  computer: count => `used the computer ${times(count)}`,
  worktree: () => 'managed worktrees',
  dev_server: () => 'managed dev servers',
  pr_follow: () => 'checked pull requests',
  logbook: () => 'updated logbook',
  account: () => 'checked accounts',
  connection: () => 'checked connections',
  addon: () => 'managed add-ons',
  plugin: () => 'checked plugins',
  pc: () => 'checked PCs',
  update: () => 'checked updates',
  model: () => 'checked models',
  skill: count => `used ${plural(count, 'skill')}`,
  page: count => `drew ${plural(count, 'page')}`,
}

function commandOf(input: unknown) {
  return isRecord(input) && typeof input.command === 'string' ? input.command : ''
}

function actionOf(input: unknown) {
  return isRecord(input) && typeof input.action === 'string' ? input.action.toLowerCase() : ''
}

function kindOf(call: ToolCallBlock): Kind | undefined {
  const plain = call.name.replace(/^mcp_/, '').toLowerCase()
  const base = KINDS[plain] ?? KINDS[plain.split(/[_\-.]/)[0] ?? plain]
  if (base === 'shell' && /\btest\b/.test(commandOf(call.input))) return 'test'
  if (base === 'memory' && actionOf(call.input) === 'search') return 'memory_search'
  if (base === 'web' && actionOf(call.input) === 'fetch') return 'web_fetch'
  return base
}

function callsIn(work: Item[]): ToolCallBlock[] {
  return work.flatMap(item => (item.kind === 'tools' ? item.steps.flatMap(step => (step.kind === 'tool' ? [step.tool.call] : [])) : []))
}

function withNested(calls: ToolCallBlock[], nested: ToolCallBlock[]) {
  return calls.flatMap(call => [call, ...nested.filter(inner => inner.id.startsWith(`${call.id}.`))])
}

function pathsOf(input: unknown): string[] {
  if (!isRecord(input)) return []
  const own = typeof input.path === 'string' ? [input.path] : []
  const changed = Array.isArray(input.edits) ? input.edits.flatMap(pathsOf) : []
  return [...own, ...changed]
}

function keysOf(call: ToolCallBlock, kind: Kind) {
  const paths = FILE_KINDS.has(kind) ? pathsOf(call.input) : []
  return paths.length ? paths : [call.id]
}

function summaryOf(work: Item[], nested: ToolCallBlock[]) {
  const done = new Map<Kind, Set<string>>()
  for (const call of withNested(callsIn(work), nested)) {
    const kind = kindOf(call)
    if (!kind) continue
    const keys = done.get(kind) ?? new Set()
    keysOf(call, kind).forEach(key => keys.add(key))
    done.set(kind, keys)
  }
  return [...done]
    .slice(0, SHOWN)
    .map(([kind, keys]) => PHRASES[kind](keys.size))
    .join(', ')
}

export { summaryOf }
