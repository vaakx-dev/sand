import { markSandbox } from '@sand/boot'
import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lockHost } from '../src/app/host'

test('a second host cannot start before the first publishes its addresses', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-host-'))
  const main = join(import.meta.dir, '../src/main.ts')
  try {
    await markSandbox(home)
    await Bun.write(join(home, 'sand.toml'), '[host]\nport = 0\n')
    const release = lockHost(home)
    try {
      const child = Bun.spawn([process.execPath, main, '--home', home, 'host'], { timeout: 15_000, stderr: 'pipe' })
      expect(await child.exited).toBe(1)
      expect(await new Response(child.stderr).text()).toContain('already running')
    } finally {
      release()
    }
    const releaseNext = lockHost(home)
    releaseNext()
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}, 20_000)
