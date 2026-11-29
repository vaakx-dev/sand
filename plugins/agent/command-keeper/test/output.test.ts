import { expect, test } from 'bun:test'
import { outputTail } from '../src/contract'

test('reads come in 10,000-character pages, each naming the cursor to read on from', () => {
  const output = outputTail()
  output.write('a'.repeat(10_000) + 'b'.repeat(10_000) + 'c'.repeat(5_000))

  expect(output.read()).toBe(`${'a'.repeat(10_000)}\n[cursor 10000, 15000 more characters: read on from this cursor]`)
  expect(output.read(10_000)).toBe(`${'b'.repeat(10_000)}\n[cursor 20000, 5000 more characters: read on from this cursor]`)
  expect(output.read(20_000)).toBe(`${'c'.repeat(5_000)}\n[cursor 25000]`)
  expect(output.read(25_000)).toBe('(no new output)\n[cursor 25000]')
})

test('a read from before the kept output says how much was dropped and starts at the oldest kept character', () => {
  const output = outputTail()
  output.write('a'.repeat(40_000) + 'b'.repeat(30_000))

  expect(output.read()).toBe(`… 40000 earlier characters dropped\n${'b'.repeat(10_000)}\n[cursor 50000, 20000 more characters: read on from this cursor]`)
})
