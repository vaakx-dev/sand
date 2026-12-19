import { expect, test } from 'bun:test'
import { probe } from '../src/probe'

test('probes discard partial output on failure or timeout', async () => {
  const command = (end: string) => [process.execPath, '-e', 'console.log(42); ' + end]
  expect(await probe(command(''))).toBe('42')
  expect(await probe(command('process.exit(1)'))).toBeUndefined()
  expect(await probe(command('setTimeout(() => {}, 30000)'), 100)).toBeUndefined()
}, 5000)
