import { expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadPcIdentity } from '../src/pc'

test('concurrent loadPcIdentity calls on a fresh home share one identity with no errors', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-identity-'))
  try {
    const loaded = await Promise.all(Array.from({ length: 10 }, () => loadPcIdentity(home)))
    const [first] = loaded
    expect(first).toBeDefined()
    for (const identity of loaded) expect(identity).toEqual(first!)
    expect(await loadPcIdentity(home)).toEqual(first!)
    expect(await readdir(join(home, 'devices'))).toEqual(['identity.json'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
