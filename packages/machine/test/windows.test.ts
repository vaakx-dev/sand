import { expect, test } from 'bun:test'
import { ProcessTable } from '../src/windows'

test('the Windows table grows once and caches names only for the lifetime of a process', () => {
  let pid = 42
  let created = 1n
  let letter = 'A'
  const buffers = new Set<DataView>()
  const table = new ProcessTable((address, view, needed) => {
    buffers.add(view)
    if (buffers.size === 1) {
      needed[0] = view.byteLength + 1
      return 0xc0000004
    }
    needed[0] = 512
    view.setUint32(0x50, pid, true)
    view.setBigUint64(0x20, created, true)
    view.setUint16(0x38, 2, true)
    view.setBigUint64(0x40, BigInt(address + 256), true)
    view.setUint16(256, letter.charCodeAt(0), true)
    return 0
  })
  expect(table.scan()[0]?.name).toBe('A')
  letter = 'B'
  expect(table.scan()[0]?.name).toBe('A')
  created++
  expect(table.scan()[0]?.name).toBe('B')
  pid = 43
  table.scan()
  pid = 42
  letter = 'C'
  expect(table.scan()[0]?.name).toBe('C')
  expect(buffers.size).toBe(2)
})

test('Windows image names cannot read past the returned entry or into unused scratch space', () => {
  for (const start of [-1, 255, 512]) {
    const table = new ProcessTable((address, view, needed) => {
      needed[0] = 256
      view.setUint16(0x38, 4, true)
      view.setBigUint64(0x40, BigInt(address + start), true)
      return 0
    })
    expect(table.scan()[0]?.name).toBe('')
  }
  const truncated = new ProcessTable((_, view, needed) => {
    needed[0] = 256
    view.setUint32(0, 0xffffffff, true)
    return 0
  })
  expect(truncated.scan()).toEqual([])
})
