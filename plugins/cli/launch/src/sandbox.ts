import { markSandbox } from '@sand/boot'
import { pairLink } from '@sand/devices-contract'
import type { Daemon } from '@sand/host-daemon/contract'
import { tildeHome } from '@sand/util'
import { cpSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pageUrl } from './page-url'

type OutputFormat = 'text' | 'json'

const SETTINGS = '[host]\nport = 0\n'

const BORROWED = ['plugins']

function copyBorrowed(home: string, box: string): void {
  for (const name of BORROWED) {
    const from = join(home, name)
    if (existsSync(from)) cpSync(from, join(box, name), { recursive: true })
  }
}

async function ownSettings(home: string): Promise<string> {
  const file = Bun.file(join(home, 'sandbox.toml'))
  return (await file.exists()) ? `\n${await file.text()}` : ''
}

async function sandbox(daemon: Daemon, home: string, format: OutputFormat = 'text'): Promise<void> {
  const box = mkdtempSync(join(tmpdir(), 'sand-sandbox-'))
  await markSandbox(box)
  await Bun.write(join(box, 'sand.toml'), SETTINGS + (await ownSettings(home)))
  copyBorrowed(home, box)
  const sandboxed = daemon.at(box)
  const { info } = await sandboxed.ensure()
  const { token } = await sandboxed.request(pairLink, { kind: 'device' })
  const pairUrl = pageUrl(info.url, token)
  if (format === 'json') {
    console.log(JSON.stringify({ home: box, pid: info.pid, url: info.url, pairUrl }))
    return
  }
  const shownBox = tildeHome(box)
  console.log(
    [
      `started a throwaway sand (pid ${info.pid}) in ${shownBox}`,
      `open it paired: ${pairUrl}`,
      `stop it: sand --home "${shownBox}" stop, then delete the folder`,
    ].join('\n'),
  )
}

export { type OutputFormat, sandbox }
