import { expect, test } from 'bun:test'
import { runCommand } from '../src'

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const waitUntilGone = async (pid: number, timeoutMs = 3_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!alive(pid)) return true
    await Bun.sleep(40)
  }
  return !alive(pid)
}

test('runCommand captures stdout, stderr, exit code, stdin and streaming callbacks', async () => {
  const seenOut: string[] = []
  const seenErr: string[] = []
  const result = await runCommand(
    [
      process.execPath,
      '-e',
      'const input = await new Response(Bun.stdin.stream()).text(); process.stdout.write("out:" + input); process.stderr.write("err:ok"); process.exit(3)',
    ],
    {
      stdin: 'hello',
      onStdout: text => seenOut.push(text),
      onStderr: text => seenErr.push(text),
    },
  )

  expect(result).toEqual({
    code: 3,
    stdout: 'out:hello',
    stderr: 'err:ok',
    timedOut: false,
    aborted: false,
  })
  expect(seenOut.join('')).toBe('out:hello')
  expect(seenErr.join('')).toBe('err:ok')
})

test('runCommand unsets env keys given undefined and passes overrides', async () => {
  const prev = process.env.SAND_RUN_TEST_REMOVED
  process.env.SAND_RUN_TEST_REMOVED = 'present'
  try {
    const result = await runCommand(
      [
        process.execPath,
        '-e',
        'process.stdout.write(JSON.stringify({ removed: process.env.SAND_RUN_TEST_REMOVED ?? null, added: process.env.SAND_RUN_TEST_ADDED ?? null }))',
      ],
      {
        env: { SAND_RUN_TEST_REMOVED: undefined, SAND_RUN_TEST_ADDED: 'value' },
      },
    )
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ removed: null, added: 'value' })
  } finally {
    if (prev === undefined) delete process.env.SAND_RUN_TEST_REMOVED
    else process.env.SAND_RUN_TEST_REMOVED = prev
  }
})

test('runCommand kills the full process tree on timeout and drains streams', async () => {
  const script = `
    const child = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { stdout: 'inherit', stderr: 'inherit' })
    process.stdout.write(String(child.pid) + '\\n')
    setInterval(() => {}, 1000)
  `
  const result = await runCommand([process.execPath, '-e', script], { timeoutMs: 350 })

  expect(result.timedOut).toBe(true)
  expect(result.aborted).toBe(false)
  expect(result.code).toBeNull()
  const grandchildPid = Number(result.stdout.trim())
  expect(Number.isInteger(grandchildPid) && grandchildPid > 0).toBe(true)
  expect(await waitUntilGone(grandchildPid)).toBe(true)
})

test('runCommand tears down the process tree on abort and short-circuits when already aborted', async () => {
  const preAborted = new AbortController()
  preAborted.abort()
  const skipped = await runCommand([process.execPath, '-e', 'process.stdout.write("ran")'], { signal: preAborted.signal })
  expect(skipped).toEqual({ code: null, stdout: '', stderr: '', timedOut: false, aborted: true })

  const controller = new AbortController()
  const script = `
    const child = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { stdout: 'inherit', stderr: 'inherit' })
    process.stdout.write(String(child.pid) + '\\n')
    setInterval(() => {}, 1000)
  `
  let grandchildPid = 0
  const result = await runCommand([process.execPath, '-e', script], {
    signal: controller.signal,
    onStdout: text => {
      const parsed = Number(text.trim())
      if (parsed > 0 && !grandchildPid) {
        grandchildPid = parsed
        controller.abort()
      }
    },
  })

  expect(result.aborted).toBe(true)
  expect(result.timedOut).toBe(false)
  expect(result.code).toBeNull()
  expect(grandchildPid).toBeGreaterThan(0)
  expect(await waitUntilGone(grandchildPid)).toBe(true)
})
