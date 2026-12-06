import { expect, test } from 'bun:test'
import { run } from '../src/run'

test('caps large command output in memory while preserving head and tail', async () => {
  const script = `
    process.stdout.write('START_MARKER\\n')
    const chunk = 'x'.repeat(8192) + '\\n'
    for (let i = 0; i < 60; i++) process.stdout.write(chunk)
    process.stdout.write('END_MARKER\\n')
  `
  const outcome = await run([process.execPath, '-e', script], {
    cwd: process.cwd(),
    signal: new AbortController().signal,
    silence: 10_000,
    limit: 20_000,
  })

  expect(outcome.code).toBe(0)
  expect(outcome.stdout.startsWith('START_MARKER\n')).toBe(true)
  expect(outcome.stdout).toContain('characters omitted')
  expect(outcome.stdout.trimEnd().endsWith('END_MARKER')).toBe(true)
  expect(outcome.stdout.length).toBeLessThan(300_000)
})
