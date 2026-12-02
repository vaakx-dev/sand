import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'

const main = join(import.meta.dir, '../../../../../../apps/sand/src/main.ts')

const sand = async (home: string, ...args: string[]) => {
  const run = Bun.spawn([process.execPath, main, '--home', home, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
  if (code !== 0) throw new Error(`sand ${args.join(' ')} failed: ${err || out}`)
  return out
}

const printed = (out: string, pattern: RegExp) => {
  const found = out.match(pattern)?.[1]?.trim()
  if (!found) throw new Error(`sand sandbox printed no ${pattern}:\n${out}`)
  return found
}

export type Reply = { text: string | string[]; afterMs?: number; hold?: boolean; call?: { name: string; input: Record<string, string | boolean> } }

interface SandboxOptions {
  features?: string[]
  sources?: Record<string, Reply[]>
}

const CHUNK_GAP_MS = 300

const textToml = (text: string) => `{ type = "text", text = ${JSON.stringify(text)} }`

const callToml = ({ name, input }: NonNullable<Reply['call']>) => {
  const fields = Object.entries(input).map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
  return `{ type = "call", name = ${JSON.stringify(name)}, input = { ${fields.join(', ')} } }`
}

const waitToml = (ms: number) => `{ type = "wait", ms = ${ms} }`

const replyToml = ({ text, afterMs, hold, call }: Reply) => {
  const chunks = [text].flat().map(textToml).join(`, ${waitToml(CHUNK_GAP_MS)}, `)
  const parts = [afterMs && waitToml(afterMs), chunks, call && callToml(call), hold && '{ type = "hold" }'].filter(Boolean)
  return `[${parts.join(', ')}]`
}

const sourceToml = (id: string, replies: Reply[]) =>
  `[[plugins.replay.sources]]\nid = "${id}"\nmodels = ["script"]\nreplies = [${replies.map(replyToml).join(', ')}]\n`

export const startSandbox = async (replies: Reply[], { features = [], sources = {} }: SandboxOptions = {}) => {
  const home = mkdtempSync(join(tmpdir(), 'sand-chat-'))
  const allSources = Object.entries({ replay: replies, ...sources }).map(([id, scripted]) => sourceToml(id, scripted))
  await Bun.write(
    join(home, 'sandbox.toml'),
    `[features]\n${features.map(id => `${id} = true\n`).join('')}\n${allSources.join('\n')}\n[plugins.model.default]\nmodel = "replay/script"\n\n[plugins.thread-titles]\nenabled = false\n`,
  )
  const out = await sand(home, 'sandbox')
  rmSync(home, { recursive: true, force: true })
  const box = printed(out, /throwaway sand \(pid \d+\) in (.+)$/m)
  return {
    url: printed(out, /open it paired: (\S+)/),
    pairedUrl: async () => printed(await sand(box, 'serve'), /open it paired: (\S+)/),
    async stop() {
      await sand(box, 'stop')
      rmSync(box, { recursive: true, force: true })
    },
  }
}

export const newChat = async (page: Page) => {
  await page.getByRole('button', { name: 'New thread' }).first().click()
  await page.getByRole('textbox').first().waitFor()
}
