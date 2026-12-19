import { dlopen, FFIType, type Pointer, ptr } from 'bun:ffi'
import type { ProcessInfo } from './process'

const SYSTEM_PROCESS_INFORMATION = 5
const STATUS_INFO_LENGTH_MISMATCH = 0xc0000004
const START_BUFFER_BYTES = 1 << 20
const SPARE_BUFFER_BYTES = 1 << 16
const CREATE_TIME_OFFSET = 0x20
const USER_TIME_OFFSET = 0x28
const KERNEL_TIME_OFFSET = 0x30
const IMAGE_NAME_LENGTH_OFFSET = 0x38
const IMAGE_NAME_BUFFER_OFFSET = 0x40
const PROCESS_ID_OFFSET = 0x50
const PARENT_ID_OFFSET = 0x58
const PRIVATE_BYTES_OFFSET = 0xc8
const HEADER_BYTES = PRIVATE_BYTES_OFFSET + 8
const TICKS_PER_MS = 10_000
const UTF16 = new TextDecoder('utf-16le')

interface ImageName {
  created: bigint
  name: string
  seen: number
}

type Query = (address: Pointer, view: DataView, needed: Uint32Array) => number

function nativeQuery(): Query {
  const { NtQuerySystemInformation } = dlopen('ntdll.dll', {
    NtQuerySystemInformation: { args: [FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
  }).symbols
  return (address, view, needed) => NtQuerySystemInformation(SYSTEM_PROCESS_INFORMATION, address, view.byteLength, ptr(needed))
}

class ProcessTable {
  readonly #query: Query
  readonly #needed = new Uint32Array(1)
  readonly #names = new Map<number, ImageName>()
  #view = new DataView(new ArrayBuffer(START_BUFFER_BYTES))
  #address = ptr(this.#view)
  #generation = 0

  constructor(query: Query = nativeQuery()) {
    this.#query = query
  }

  #refresh() {
    for (;;) {
      const size = this.#view.byteLength
      const status = this.#query(this.#address, this.#view, this.#needed) >>> 0
      const used = this.#needed[0]!
      if (status === 0) return Math.min(used, size)
      if (status !== STATUS_INFO_LENGTH_MISMATCH || used <= size) throw new Error(`NtQuerySystemInformation failed with status 0x${status.toString(16)}`)
      this.#view = new DataView(new ArrayBuffer(used + SPARE_BUFFER_BYTES))
      this.#address = ptr(this.#view)
    }
  }

  #name(pid: number, offset: number, end: number) {
    const view = this.#view
    const created = view.getBigUint64(offset + CREATE_TIME_OFFSET, true)
    const cached = this.#names.get(pid)
    if (cached?.created === created) {
      cached.seen = this.#generation
      return cached.name
    }
    const length = view.getUint16(offset + IMAGE_NAME_LENGTH_OFFSET, true)
    if (!length) return 'System Idle Process'
    const start = Number(view.getBigUint64(offset + IMAGE_NAME_BUFFER_OFFSET, true)) - this.#address
    if (length % 2 || start < offset + HEADER_BYTES || start + length > end) return ''
    const name = UTF16.decode(new Uint8Array(view.buffer, start, length))
    this.#names.set(pid, { created, name, seen: this.#generation })
    return name
  }

  scan() {
    const used = this.#refresh()
    const view = this.#view
    const found: ProcessInfo[] = []
    this.#generation++
    for (let offset = 0; offset + HEADER_BYTES <= used;) {
      const next = view.getUint32(offset, true)
      const end = next ? offset + next : used
      if (end < offset + HEADER_BYTES || end > used) break
      const pid = view.getUint32(offset + PROCESS_ID_OFFSET, true)
      found.push({
        pid,
        parent: view.getUint32(offset + PARENT_ID_OFFSET, true),
        name: this.#name(pid, offset, end),
        bytes: Number(view.getBigUint64(offset + PRIVATE_BYTES_OFFSET, true)),
        cpuMs: Number(view.getBigUint64(offset + USER_TIME_OFFSET, true) + view.getBigUint64(offset + KERNEL_TIME_OFFSET, true)) / TICKS_PER_MS,
      })
      offset = end
    }
    this.#names.forEach((image, pid) => {
      if (image.seen !== this.#generation) this.#names.delete(pid)
    })
    return found
  }
}

let table: ProcessTable | undefined

function windowsProcesses() {
  return (table ??= new ProcessTable()).scan()
}

export { ProcessTable, windowsProcesses }
