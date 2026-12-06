import { expect, test } from 'bun:test'
import { assignToPool, setPoolCpuRate, spawn } from '../src'

test.skipIf(process.platform !== 'win32')('assigns child processes to the shared CPU-capped pool alongside per-command jobs', async () => {
  const standalone = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true })
  try {
    expect(assignToPool(standalone.pid)).toBe(true)
    expect(setPoolCpuRate(7500)).toBe(true)
  } finally {
    setPoolCpuRate(8000)
    standalone.kill()
    await standalone.exited
  }

  const managed = spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], 'ignore', {
    cwd: process.cwd(),
    killOnClose: true,
    priority: 'below-normal',
  })
  try {
    await managed.killTree()
    expect(await managed.child.exited).not.toBe(0)
  } finally {
    managed.child.kill()
  }
})
