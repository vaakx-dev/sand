import { agents } from '@sand/agents/contract'
import { readHistory, sessions } from '@sand/chats/contract'
import type { Context } from 'drydock'
import { opendir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { Replacement } from '../contract'

const LIMIT = 80
const manifest = z.object({ name: z.string().optional(), dependencies: z.record(z.string(), z.unknown()).optional() })

async function packages(folder: string) {
  const file = Bun.file(join(folder, 'package.json'))
  if (!file.size || file.size > 256_000) return []
  const { name, dependencies } = manifest.parse(await file.json())
  return [...(name ? [name] : []), ...Object.keys(dependencies ?? {}).slice(0, 16)]
}

async function files(folder: string) {
  const names: string[] = []
  for await (const file of await opendir(folder)) {
    if (!file.name.startsWith('.') && file.name !== 'node_modules') names.push(file.name)
    if (names.length === 48) break
  }
  return names
}

async function modified(folder: string) {
  const git = Bun.spawn(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain', '--no-renames', '-z', '-uno'], {
    cwd: folder, stdout: 'pipe', stderr: 'ignore', timeout: 800, windowsHide: true,
  })
  const names: string[] = []
  let tail = ''
  try {
    for await (const block of git.stdout.pipeThrough(new TextDecoderStream())) {
      const rows = (tail + block).split('\0')
      tail = rows.pop() ?? ''
      for (const row of rows) {
        names.push(basename(row.slice(3)))
        if (names.length === 20) return names
      }
    }
  } finally {
    if (git.exitCode === null) git.kill()
    await git.exited
  }
  return names
}

async function workspace(folder: string) {
  const parts = await Promise.all([modified, packages, files].map(read => read(folder).catch(() => [])))
  return [basename(folder), ...parts.flat()]
}

function terms(dictionary: Replacement[], names: string[], messages: string[], project: string[]) {
  const result = new Map<string, string>()
  function add(value: string) {
    const key = value.toLowerCase()
    if (value.length > 1 && value.length <= 64 && !/[<>\p{Cc}]/u.test(value) && !result.has(key) && result.size < LIMIT) result.set(key, value)
  }
  for (const entry of dictionary.slice(0, 32)) add(entry.term)
  for (const name of names.slice(0, 10)) add(name)
  for (const text of messages.slice(-5).reverse()) {
    for (const match of text.slice(-2048).matchAll(/`([\w./@-]+)`|\b[a-zA-Z][\w-]*\b/g)) {
      if (match[1]) add(match[1])
      else if (/[a-z][A-Z]|\w[_-]\w/.test(match[0])) add(match[0])
      if (result.size >= 60) break
    }
  }
  for (const value of project) add(value)
  return [...result.values()]
}

function collector(ctx: Context) {
  const folders = new Map<string, { expires: number; words: Promise<string[]> }>()
  function folderWords(folder: string) {
    const existing = folders.get(folder)
    if (existing && existing.expires > Date.now()) return existing.words
    if (folders.size >= 16) folders.delete(folders.keys().next().value!)
    const words = Promise.resolve().then(() => workspace(folder))
    folders.set(folder, { expires: Date.now() + 30_000, words })
    return words
  }
  return (thread: string | undefined, dictionary: Replacement[]) => {
    const chat = thread && ctx.get(sessions)?.open(thread)
    const directory = ctx.get(agents)
    const active = chat && directory?.get(chat.id)
    const nearby = active ? directory?.discover(active.id) : directory?.list({ role: 'bot' })
    const names = (nearby ?? []).slice(0, 9).map(agent => agent.name)
    if (!chat) return terms(dictionary, names, [], [])
    if (active) names.unshift(active.name)
    const recent = chat.page(undefined, { entries: 24, bytes: 48_000 })
    const messages = readHistory(recent.entries, { limit: 5 }).items.map(item => item.text)
    const words = terms(dictionary, names, messages, [])
    if (chat.cwd) void folderWords(chat.cwd).then(project => words.splice(0, words.length, ...terms(dictionary, names, messages, project)))
    return words
  }
}

export { collector, terms, workspace }
