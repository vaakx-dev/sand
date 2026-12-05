import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Entry, MemoryRef } from './contract'
import { stableId, topicOf } from './entry'
import { type Parsed, parse } from './markdown'

const MEMORY_FILE = 'memory.md'
const NOTES_FOLDER = 'notes'
const NOTE_EXTENSION = '.md'
const MIGRATED_FOLDER = 'migrated'

const textOf = async (path: string) => {
  const file = Bun.file(path)
  return (await file.exists()) ? file.text() : ''
}

const notesIn = async (folder: string) => {
  const where = join(folder, NOTES_FOLDER)
  const files = existsSync(where) ? await readdir(where) : []
  const notes = files.filter(file => file.endsWith(NOTE_EXTENSION))
  return Promise.all(notes.map(async file => ({ name: file.slice(0, -NOTE_EXTENSION.length), text: await textOf(join(where, file)) })))
}

const imported = (ref: MemoryRef, { kind, topic, text }: Parsed, now: number): Entry => ({
  id: stableId(JSON.stringify([ref.space, ref.id, kind, topic, text])),
  kind,
  topic,
  text,
  source: 'import',
  created: now,
  updated: now,
  verifiedAt: now,
  ttlDays: null,
  supersedes: null,
  conflicts: null,
  status: 'active',
  trigger: null,
  tasks: [],
})

const legacyEntries = async (ref: MemoryRef, folder: string, now: number) => {
  const [memoryText, notes] = await Promise.all([textOf(join(folder, MEMORY_FILE)), notesIn(folder)])
  const parsed = [...parse(memoryText), ...notes.flatMap(note => parse(note.text, { kind: 'observation', topic: topicOf(note.name) }))]
  return [...new Map(parsed.map(line => imported(ref, line, now)).map(entry => [entry.id, entry])).values()]
}

const moveInto = async (from: string, to: string) => {
  await cp(from, to, { recursive: true, force: false, errorOnExist: true })
  await rm(from, { recursive: true, force: true })
}

const freeAside = (folder: string) => {
  const named = (copy: number) => join(folder, copy === 1 ? MIGRATED_FOLDER : `${MIGRATED_FOLDER}-${copy}`)
  let copy = 1
  while (existsSync(named(copy))) copy++
  return named(copy)
}

const setAsideLegacy = async (folder: string) => {
  const legacy = [MEMORY_FILE, NOTES_FOLDER].filter(name => existsSync(join(folder, name)))
  if (!legacy.length) return
  const aside = freeAside(folder)
  await mkdir(aside, { recursive: true })
  await Promise.all(legacy.map(name => moveInto(join(folder, name), join(aside, name))))
}

export { legacyEntries, setAsideLegacy }
