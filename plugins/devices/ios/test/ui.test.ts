import { describe, expect, test } from 'bun:test'
import type { IosCommandExec, IosExecResult, IosUiDriverInfo } from '../src/host/app'
import { createIosUiDriver, parseIosAccessibilityTree } from '../src/host/ui'

function makePngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return bytes
}

function makeExec(options: {
  driver: IosUiDriverInfo
  onRun?: (argv: string[]) => IosExecResult
  screenshotBytes?: Uint8Array
}): { exec: IosCommandExec; commands: string[][] } {
  const commands: string[][] = []
  const exec: IosCommandExec = {
    async simctl() {
      return { stdout: '', stderr: '', code: 0 }
    },
    async screenshot() {
      return options.screenshotBytes ?? makePngHeader(390, 844)
    },
    async run(argv) {
      commands.push(argv)
      return options.onRun ? options.onRun(argv) : { stdout: '', stderr: '', code: 0 }
    },
    async uiDriver() {
      return options.driver
    },
    isMac() {
      return true
    },
  }
  return { exec, commands }
}

describe('parseIosAccessibilityTree', () => {
  test('parses idb/axe tree into compact visible nodes with refs', () => {
    const tree = JSON.stringify([
      {
        type: 'Application',
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [
          { type: 'Button', AXLabel: 'Sign In', AXUniqueId: 'login-btn', frame: { x: 20, y: 400, width: 350, height: 48 } },
          { type: 'TextField', AXLabel: 'Email', AXValue: 'ada@example.com', AXFrame: '{{20, 300}, {350, 44}}' },
          { type: 'StaticText', title: 'Welcome', frame: { x: 20, y: 100, width: 200, height: 30 } },
          { type: 'Button', AXLabel: 'Offscreen', frame: { x: 0, y: 950, width: 100, height: 40 } },
        ],
      },
    ])

    const snap = parseIosAccessibilityTree(tree, 'SIM-1', { width: 390, height: 844 }, 'idb')
    expect(snap.sparse).toBe(false)
    expect(snap.nodes).toHaveLength(3)
    expect(snap.nodes[0]).toMatchObject({
      ref: '@e1',
      role: 'button',
      label: 'Sign In',
      identifier: 'login-btn',
      bounds: { x: 20, y: 400, width: 350, height: 48 },
    })
    expect(snap.nodes[1]).toMatchObject({
      ref: '@e2',
      role: 'textfield',
      label: 'Email',
      value: 'ada@example.com',
      bounds: { x: 20, y: 300, width: 350, height: 44 },
    })
  })

  test('marks sparse when few semantic nodes exist', () => {
    const snap = parseIosAccessibilityTree('[{"type":"Button","label":"Only","frame":{"x":10,"y":10,"width":50,"height":30}}]', 'SIM-1', { width: 390, height: 844 }, 'axe')
    expect(snap.sparse).toBe(true)
    expect(snap.hint).toBeDefined()
  })
})

describe('createIosUiDriver', () => {
  test('gracefully falls back when neither idb nor axe is installed', async () => {
    const { exec } = makeExec({ driver: { kind: 'simctl' }, screenshotBytes: makePngHeader(1170, 2532) })
    const driver = createIosUiDriver({ exec, settleMs: 0, pollMs: 5 })

    const snap = await driver.snapshot('SIM-1')
    expect(snap.driver).toBe('simctl')
    expect(snap.sparse).toBe(true)
    expect(snap.hint).toContain('idb')

    const shot = await driver.act({ udid: 'SIM-1', action: 'screenshot', annotate: true })
    expect(shot.ok).toBe(true)
    expect(shot.width).toBe(1170)
    expect(shot.height).toBe(2532)
    expect(shot.mimeType).toBe('image/png')
    expect(shot.snapshot?.driver).toBe('simctl')

    const btn = await driver.act({ udid: 'SIM-1', action: 'button', button: 'home' })
    expect(btn.ok).toBe(false)
    expect(btn.detail).toContain('idb')

    const ctrlShot = await driver.control('SIM-1', { type: 'button', button: 'screenshot' })
    expect(ctrlShot.ok).toBe(true)
    expect(ctrlShot.imageBase64).toBeDefined()
  })

  test('supports tap by ref, scroll_until, and wait modes with idb', async () => {
    let describeCalls = 0
    const pages = [
      JSON.stringify([
        { type: 'Button', label: 'Item 1', frame: { x: 10, y: 100, width: 100, height: 40 } },
        { type: 'Button', label: 'Item 2', frame: { x: 10, y: 200, width: 100, height: 40 } },
        { type: 'Button', label: 'Item 3', frame: { x: 10, y: 300, width: 100, height: 40 } },
      ]),
      JSON.stringify([
        { type: 'Button', label: 'Item 4', frame: { x: 10, y: 100, width: 100, height: 40 } },
        { type: 'Button', label: 'Target Row', frame: { x: 10, y: 200, width: 100, height: 40 } },
        { type: 'Button', label: 'Item 6', frame: { x: 10, y: 300, width: 100, height: 40 } },
      ]),
    ]

    const { exec, commands } = makeExec({
      driver: { kind: 'idb', binary: '/opt/homebrew/bin/idb' },
      onRun: argv => {
        if (argv[2] === 'describe-all') {
          const idx = Math.min(describeCalls, pages.length - 1)
          describeCalls += 1
          return { stdout: pages[idx] ?? '[]', stderr: '', code: 0 }
        }
        return { stdout: '', stderr: '', code: 0 }
      },
    })

    const driver = createIosUiDriver({ exec, settleMs: 0, pollMs: 5 })

    const scrollRes = await driver.act({ udid: 'SIM-1', action: 'scroll_until', match: 'Target Row', maxScrolls: 3 })
    expect(scrollRes.ok).toBe(true)
    expect(scrollRes.matched?.label).toBe('Target Row')
    expect(commands.some(c => c[2] === 'swipe')).toBe(true)

    const tapRes = await driver.act({ udid: 'SIM-1', action: 'tap', ref: '@e2' })
    expect(tapRes.ok).toBe(true)
    expect(commands.some(c => c[2] === 'tap' && c[3] === '60' && c[4] === '220')).toBe(true)

    const stableRes = await driver.act({ udid: 'SIM-1', action: 'wait', mode: 'stable', timeoutMs: 200 })
    expect(stableRes.ok).toBe(true)

    const presentRes = await driver.act({ udid: 'SIM-1', action: 'wait', mode: 'present', match: 'Target Row', timeoutMs: 200 })
    expect(presentRes.ok).toBe(true)

    const absentRes = await driver.act({ udid: 'SIM-1', action: 'wait', mode: 'absent', match: 'Missing Label', timeoutMs: 200 })
    expect(absentRes.ok).toBe(true)
  })
})
