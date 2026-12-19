import { type Listed, mapConcurrent, STAT_CONCURRENCY } from '@sand/app-plan'
import { dlopen, FFIType, ptr } from 'bun:ffi'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { conversationsFolder, DATABASE_SUFFIX } from '../conversation'

const WAL_SUFFIX = '-wal'
const FIND_DATA_BYTES = 592
const FILE_ATTRIBUTE_DIRECTORY = 0x10
const WRITE_TIME_OFFSET = 20
const SIZE_HIGH_OFFSET = 28
const SIZE_LOW_OFFSET = 32
const FILE_NAME_OFFSET = 44
const MAX_NAME_CHARS = 260
const FIND_EX_INFO_BASIC = 1
const FIND_EX_SEARCH_NAME_MATCH = 0
const FIND_FIRST_EX_LARGE_FETCH = 2
const INVALID_HANDLE = 0xffffffffffffffffn
const FILETIME_EPOCH_TICKS = 116_444_736_000_000_000n
const TICKS_PER_MS = 10_000n
const MAX_WIN32_DIR_CHARS = 240
const UTF16 = new TextDecoder('utf-16le')

interface EntryMeta {
  size: number
  mtimeMs: number
}

function loadWin32() {
  return dlopen('kernel32.dll', {
    FindFirstFileExW: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.u64 },
    FindNextFileW: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
    FindClose: { args: [FFIType.u64], returns: FFIType.i32 },
  }).symbols
}

type Win32Find = ReturnType<typeof loadWin32>

let win32: Win32Find | undefined

function win32Find(): Win32Find {
  return (win32 ??= loadWin32())
}

function encodeWide(text: string): Uint16Array {
  const buffer = new Uint16Array(text.length + 1)
  for (let i = 0; i < text.length; i++) buffer[i] = text.charCodeAt(i)
  return buffer
}

function mtimeMsOf(view: DataView): number {
  const ticks = view.getBigUint64(WRITE_TIME_OFFSET, true) - FILETIME_EPOCH_TICKS
  return Number(ticks / TICKS_PER_MS) + Number(ticks % TICKS_PER_MS) / Number(TICKS_PER_MS)
}

function sizeOf(view: DataView): number {
  return view.getUint32(SIZE_HIGH_OFFSET, true) * 4_294_967_296 + view.getUint32(SIZE_LOW_OFFSET, true)
}

function nameOf(buffer: ArrayBuffer, chars: Uint16Array): string {
  let length = 0
  while (length < MAX_NAME_CHARS && chars[length] !== 0) length++
  return UTF16.decode(new Uint8Array(buffer, FILE_NAME_OFFSET, length * 2))
}

function combine(folder: string, databases: Map<string, EntryMeta>, wals: Map<string, EntryMeta>): Listed[] {
  const listed: Listed[] = []
  for (const [name, file] of databases) {
    const wal = wals.get(name + WAL_SUFFIX)
    listed.push({
      path: join(folder, name),
      size: file.size,
      mtimeMs: Math.max(file.mtimeMs, wal?.mtimeMs ?? 0),
      stamp: [file.mtimeMs, file.size, wal?.mtimeMs, wal?.size].join(':'),
    })
  }
  return listed
}

function listWindows(folder: string): Listed[] | undefined {
  if (folder.length > MAX_WIN32_DIR_CHARS) return undefined
  const api = win32Find()
  const pattern = encodeWide(join(folder, `*${DATABASE_SUFFIX}*`))
  const buffer = new ArrayBuffer(FIND_DATA_BYTES)
  const view = new DataView(buffer)
  const chars = new Uint16Array(buffer, FILE_NAME_OFFSET, MAX_NAME_CHARS)
  const dataPtr = ptr(buffer)
  const handle = api.FindFirstFileExW(ptr(pattern), FIND_EX_INFO_BASIC, dataPtr, FIND_EX_SEARCH_NAME_MATCH, null, FIND_FIRST_EX_LARGE_FETCH)
  if (handle === INVALID_HANDLE) return []
  const databases = new Map<string, EntryMeta>()
  const wals = new Map<string, EntryMeta>()
  try {
    do {
      if ((view.getUint32(0, true) & FILE_ATTRIBUTE_DIRECTORY) !== 0) continue
      const name = nameOf(buffer, chars)
      if (name.endsWith(DATABASE_SUFFIX)) databases.set(name, { size: sizeOf(view), mtimeMs: mtimeMsOf(view) })
      else if (name.endsWith(DATABASE_SUFFIX + WAL_SUFFIX)) wals.set(name, { size: sizeOf(view), mtimeMs: mtimeMsOf(view) })
    } while (api.FindNextFileW(handle, dataPtr) !== 0)
  } finally {
    api.FindClose(handle)
  }
  return combine(folder, databases, wals)
}

async function listedOf(path: string, hasWal: boolean): Promise<Listed[]> {
  const file = await stat(path).catch(() => undefined)
  if (!file) return []
  const wal = hasWal ? await stat(path + WAL_SUFFIX).catch(() => undefined) : undefined
  return [{ path, size: file.size, mtimeMs: Math.max(file.mtimeMs, wal?.mtimeMs ?? 0), stamp: [file.mtimeMs, file.size, wal?.mtimeMs, wal?.size].join(':') }]
}

async function listPosix(folder: string): Promise<Listed[]> {
  const entries = await readdir(folder).catch((): string[] => [])
  if (!entries.length) return []
  const wals = new Set<string>()
  const names: string[] = []
  for (const name of entries) {
    if (name.endsWith(DATABASE_SUFFIX)) names.push(name)
    else if (name.endsWith(DATABASE_SUFFIX + WAL_SUFFIX)) wals.add(name)
  }
  return (await mapConcurrent(names, STAT_CONCURRENCY, name => listedOf(join(folder, name), wals.has(name + WAL_SUFFIX)))).flat()
}

async function listConversations(folder?: string): Promise<Listed[]> {
  const conversations = conversationsFolder(folder)
  if (process.platform === 'win32') {
    const fast = listWindows(conversations)
    if (fast !== undefined) return fast
  }
  return listPosix(conversations)
}

export { listConversations }
