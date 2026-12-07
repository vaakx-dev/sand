import { expect, test } from 'bun:test'
import { forestOf, hasChildren, processCommandLine, processes } from '../src'

const HELD_MB = 64
const MB = 1024 * 1024
const BUSY_MS = 300

const ready = (output: ReadableStream<Uint8Array>) => output.getReader().read()

test("a child's tree holds it and its own child, with their names, the memory they use and the CPU time they spent", async () => {
  const child = Bun.spawn([
    process.execPath,
    '-e',
    `const kept = Buffer.alloc(${HELD_MB} * ${MB}, 1); Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)']); const end = Date.now() + ${BUSY_MS}; while (Date.now() < end); process.stdout.write('ready'); setInterval(() => kept.length, 1000)`,
  ], { stdout: 'pipe' })
  try {
    await ready(child.stdout)
    const tree = forestOf(await processes())([child.pid])
    const own = tree.find(entry => entry.pid === child.pid)

    expect(own).toMatchObject({ parent: process.pid, name: expect.stringMatching(/^bun/) })
    expect(own?.bytes).toBeGreaterThan(HELD_MB * MB)
    expect(own?.cpuMs).toBeGreaterThan(BUSY_MS / 2)
    expect(tree.filter(entry => entry.parent === child.pid)).toHaveLength(1)
  } finally {
    const grandchildren = forestOf(await processes())([child.pid]).filter(entry => entry.pid !== child.pid)
    grandchildren.forEach(entry => process.kill(entry.pid))
    child.kill()
  }
})

test('hasChildren reports whether a process has live child processes', async () => {
  const leaf = Bun.spawn([process.execPath, '-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)'], { stdout: 'pipe' })
  const parent = Bun.spawn(
    [
      process.execPath,
      '-e',
      'const sub = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]); process.stdout.write(String(sub.pid)); setInterval(() => {}, 1000)',
    ],
    { stdout: 'pipe' },
  )
  let grandchildPid = 0
  try {
    await ready(leaf.stdout)
    const { value } = await ready(parent.stdout)
    grandchildPid = Number(new TextDecoder().decode(value).trim())

    expect(await hasChildren(leaf.pid)).toBe(false)
    expect(await hasChildren(parent.pid)).toBe(true)
  } finally {
    if (grandchildPid > 0) try { process.kill(grandchildPid) } catch {}
    leaf.kill()
    parent.kill()
  }
})

test('processCommandLine returns the command line for a live process and undefined for a missing pid', async () => {
  const marker = `sand-machine-cmdline-${crypto.randomUUID()}`
  const child = Bun.spawn([process.execPath, '-e', `process.stdout.write("ready"); setInterval(() => {}, 1000)`, marker], { stdout: 'pipe' })
  try {
    await ready(child.stdout)
    const line = await processCommandLine(child.pid)
    expect(line).toContain(marker)
  } finally {
    child.kill()
    await child.exited
  }
  expect(await processCommandLine(child.pid)).toBeUndefined()
})
