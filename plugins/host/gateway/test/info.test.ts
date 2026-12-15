import { readServerInfo, serverInfoFile } from '@sand/boot'
import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeServerInfo, writeServerInfo } from '../src/info'

test('shutdown removes only the current host’s server record', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sand-info-'))
  const file = serverInfoFile(home)
  try {
    const url = 'http://127.0.0.1:12345'
    const other = { url, urls: [url], pid: process.pid + 1 }
    await Bun.write(file, JSON.stringify(other))
    await removeServerInfo(home)
    expect(await readServerInfo(home)).toEqual(other)
    await Bun.write(file, '{')
    await removeServerInfo(home)
    expect(await Bun.file(file).text()).toBe('{')
    await writeServerInfo(home, [url])
    await removeServerInfo(home)
    expect(await readServerInfo(home)).toBeUndefined()
    await removeServerInfo(home)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
