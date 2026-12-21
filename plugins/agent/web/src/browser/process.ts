import { connectBrowser, findBrowser, launch, type Browser } from '@sand/cdp'
import { drain, spawn, stream } from '@sand/process-tree'
import { removeFolder } from '@sand/util/fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const START_MS = 8_000
const GRACE_MS = 750
const ready = z.object({ host: z.literal('127.0.0.1'), port: z.number().int().positive(), websocket_path: z.literal('/devtools/browser') })

interface Running {
  browser: Browser
  close(): Promise<void>
}

async function endpoint(file: string, child: Bun.Subprocess, deadline: number) {
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    if (await Bun.file(file).exists()) {
      try {
        const { host, port, websocket_path } = ready.parse(await Bun.file(file).json())
        return `ws://${host}:${port}${websocket_path}`
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
      }
    }
    await Bun.sleep(15)
  }
  throw new Error('Obscura did not start')
}

function serve(command: string[], folder: string, file: string) {
  const { child, killTree } = spawn([...command, 'serve', '--port', '0', '--stealth', '--ready-file', file], 'ignore', { cwd: folder, killOnClose: true })
  let stderr = ''
  const output = [stream(child.stdout, () => {}), stream(child.stderr, text => { stderr = (stderr + text).slice(-4096) })]
  const alive = () => child.exitCode === null && child.signalCode === null
  const grace = () => Promise.race([child.exited, Bun.sleep(GRACE_MS)])

  async function stop(browser?: Browser) {
    if (browser && alive()) {
      void browser.call('Browser.close').catch(() => {})
      await grace()
    }
    if (process.platform !== 'win32' && alive()) {
      child.kill('SIGTERM')
      await grace()
    }
    if (process.platform !== 'win32' || alive()) {
      await Promise.race([killTree().catch(() => child.kill('SIGKILL')), Bun.sleep(GRACE_MS)])
    }
    if (alive()) {
      child.kill('SIGKILL')
      await grace()
    }
    await Promise.race([Promise.all([drain(output), browser?.close()]), Bun.sleep(GRACE_MS)])
    if (alive()) throw new Error('Obscura did not exit after forced shutdown')
  }

  return { child, stop, diagnostics: () => stderr }
}

async function startObscura(...command: [string, ...string[]]): Promise<Running> {
  const folder = await mkdtemp(join(tmpdir(), 'sand-obscura-'))
  const file = join(folder, 'ready.json')
  try {
    const server = serve(command, folder, file)
    try {
      const deadline = Date.now() + START_MS
      const browser = await connectBrowser(await endpoint(file, server.child, deadline), deadline)
      return { browser, close: () => server.stop(browser).finally(() => removeFolder(folder)) }
    } catch (error) {
      await server.stop()
      throw new Error(`Obscura failed to start: ${server.diagnostics()}`, { cause: error })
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
