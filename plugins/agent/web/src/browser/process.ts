import { connectBrowser, findBrowser, launch, type Browser } from '@sand/cdp'
import { removeFolder } from '@sand/util/fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const START_MS = 8_000
const ready = z.object({ host: z.literal('127.0.0.1'), port: z.number().int().positive(), websocket_path: z.literal('/devtools/browser') })

interface Running {
  browser: Browser
  close(): Promise<void>
}

async function startObscura(executable: string): Promise<Running> {
  const folder = await mkdtemp(join(tmpdir(), 'sand-obscura-'))
  const file = join(folder, 'ready.json')
  let stderr = ''
  try {
    const child = Bun.spawn([executable, 'serve', '--port', '0', '--stealth', '--ready-file', file], {
      cwd: folder, stdin: 'ignore', stdout: 'ignore', stderr: 'pipe',
    })
    const drain = async () => {
      for await (const text of child.stderr.pipeThrough(new TextDecoderStream())) stderr = (stderr + text).slice(-4096)
    }
    const output = drain()
    const kill = async () => {
      child.kill()
      await Promise.all([child.exited, output])
    }
    try {
      const deadline = Date.now() + START_MS
      while (!(await Bun.file(file).exists())) {
        if (child.exitCode !== null || Date.now() >= deadline) throw new Error('Obscura did not start')
        await Bun.sleep(15)
      }
      const { host, port, websocket_path } = ready.parse(await Bun.file(file).json())
      const browser = await connectBrowser(`ws://${host}:${port}${websocket_path}`, deadline)
      return {
        browser,
        async close() {
          await kill()
          await browser.close()
          await removeFolder(folder)
        },
      }
    } catch (error) {
      await kill()
      throw new Error(`Obscura failed to start: ${stderr}`, { cause: error })
    }
  } catch (error) {
    await removeFolder(folder)
    throw error
  }
}

async function startChrome(): Promise<Running> {
  const executable = await findBrowser()
  if (!executable) throw new Error('Install Chrome or Edge, or set CHROME_PATH')
  const profile = await mkdtemp(join(tmpdir(), 'sand-web-'))
  try {
    const browser = await launch({
      executable, profile, deadline: Date.now() + START_MS,
      args: ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-blink-features=AutomationControlled', '--disable-background-networking'],
    })
    return {
      browser,
      async close() {
        await browser.close()
        await removeFolder(profile)
      },
    }
  } catch (error) {
    await removeFolder(profile)
    throw error
  }
}

export { startChrome, startObscura, type Running }
