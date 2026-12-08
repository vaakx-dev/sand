import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IosCommandExec } from '../src/host/app'
import { createIosLogHub, parseCrashReport, parseUnifiedLogLine } from '../src/host/logs'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sand-ios-logs-'))
  tempDirs.push(dir)
  return dir
}

function makeExec(): IosCommandExec {
  return {
    async simctl() {
      return { stdout: '', stderr: '', code: 0 }
    },
    async screenshot() {
      return new Uint8Array()
    },
    async run() {
      return { stdout: '', stderr: '', code: 0 }
    },
    async uiDriver() {
      return { kind: 'simctl' }
    },
    isMac() {
      return true
    },
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

describe('parseUnifiedLogLine', () => {
  test('parses ndjson log stream entry', () => {
    const line = JSON.stringify({
      timestamp: '2026-01-15 10:20:30.123456+0000',
      processID: 4321,
      messageType: 'Error',
      processImagePath: '/Applications/DemoApp.app/DemoApp',
      subsystem: 'com.acme.network',
      category: 'http',
      eventMessage: 'Request timed out',
    })
    expect(parseUnifiedLogLine(line, 7)).toEqual({
      seq: 7,
      ts: '2026-01-15 10:20:30.123456+0000',
      pid: 4321,
      level: 'error',
      process: 'DemoApp',
      subsystem: 'com.acme.network',
      category: 'http',
      message: 'Request timed out',
    })
  })

  test('parses compact text fallback and skips invalid lines', () => {
    const compact = '2026-01-15 10:20:30.123 Er DemoApp[99:12] [com.acme.auth:login] Token expired'
    expect(parseUnifiedLogLine(compact, 2)).toEqual({
      seq: 2,
      ts: '2026-01-15 10:20:30.123',
      pid: 99,
      level: 'error',
      process: 'DemoApp',
      subsystem: 'com.acme.auth',
      category: 'login',
      message: 'Token expired',
    })
    expect(parseUnifiedLogLine('Filtering the log data using ...', 3)).toBeUndefined()
  })
})

describe('parseCrashReport', () => {
  test('parses modern JSON .ips crash report', () => {
    const header = JSON.stringify({
      app_name: 'DemoApp',
      timestamp: '2026-01-15 10:21:00.00 +0000',
      bug_type: '309',
    })
    const payload = JSON.stringify(
      {
        procName: 'DemoApp',
        captureTime: '2026-01-15 10:21:00.123 +0000',
        bundleInfo: { CFBundleIdentifier: 'com.acme.demo' },
        exception: {
          type: 'EXC_BREAKPOINT',
          signal: 'SIGTRAP',
          subtype: 'Swift runtime failure: unexpectedly found nil',
        },
        usedImages: [{ name: 'DemoApp' }, { name: 'libswiftCore.dylib' }],
        threads: [
          {
            triggered: true,
            frames: [
              { imageIndex: 0, symbol: 'HomeViewController.loadData()', symbolLocation: 44, sourceFile: 'Home.swift', sourceLine: 82 },
              { imageIndex: 1, symbol: '_assertionFailure', symbolLocation: 12 },
            ],
          },
        ],
      },
      null,
      2,
    )

    const report = parseCrashReport('/tmp/DemoApp-2026-01-15.ips', `${header}\n${payload}`)
    expect(report).toBeDefined()
    expect(report?.process).toBe('DemoApp')
    expect(report?.bundleId).toBe('com.acme.demo')
    expect(report?.exception).toContain('EXC_BREAKPOINT')
    expect(report?.stack[0]).toContain('HomeViewController.loadData()')
    expect(report?.stack[0]).toContain('Home.swift:82')
  })

  test('parses legacy text .crash report', () => {
    const legacy = [
      'Process:               LegacyApp [2048]',
      'Identifier:            com.acme.legacy',
      'Date/Time:             2026-01-15 11:00:00.000 +0000',
      'Exception Type:        EXC_BAD_ACCESS (SIGSEGV)',
      'Exception Subtype:     KERN_INVALID_ADDRESS at 0x0000000000000010',
      '',
      'Thread 0 Crashed:',
      '0   LegacyApp                     0x0000000104a1b2c0 main + 48',
      '1   dyld                          0x0000000105000100 start + 12',
    ].join('\n')

    const report = parseCrashReport('/tmp/LegacyApp.crash', legacy)
    expect(report).toBeDefined()
    expect(report?.process).toBe('LegacyApp')
    expect(report?.bundleId).toBe('com.acme.legacy')
    expect(report?.exception).toContain('EXC_BAD_ACCESS')
    expect(report?.stack).toHaveLength(2)
  })
})

describe('createIosLogHub', () => {
  test('evicts old entries from ring buffer and filters by level, process, subsystem, and sinceLastAction', async () => {
    let emitChunk: ((chunk: string) => void) | undefined
    const hub = createIosLogHub({
      exec: makeExec(),
      diagnosticReportsDir: join(tmpdir(), 'non-existent-ios-diag-dir'),
      maxBuffer: 3,
      spawnStream: (_argv, onChunk) => {
        emitChunk = onChunk
        return { async stop() {} }
      },
    })

    await hub.ensureRunning('SIM-1')
    const lines = [
      { processID: 1, messageType: 'Debug', process: 'AppA', subsystem: 'net', eventMessage: 'm1' },
      { processID: 1, messageType: 'Info', process: 'AppA', subsystem: 'net', eventMessage: 'm2' },
      { processID: 2, messageType: 'Error', process: 'AppB', subsystem: 'auth', eventMessage: 'm3' },
      { processID: 2, messageType: 'Fault', process: 'AppB', subsystem: 'auth', eventMessage: 'm4' },
    ]
    emitChunk?.(`${lines.map(l => JSON.stringify(l)).join('\n')}\n`)

    const all = await hub.tail({ udid: 'SIM-1' })
    expect(all.entries.map(e => e.message)).toEqual(['m2', 'm3', 'm4'])

    const filtered = await hub.tail({ udid: 'SIM-1', level: 'error', process: 'AppB', subsystem: 'auth' })
    expect(filtered.entries.map(e => e.message)).toEqual(['m3', 'm4'])

    hub.markAction('SIM-1')
    emitChunk?.(`${JSON.stringify({ processID: 2, messageType: 'Error', process: 'AppB', eventMessage: 'm5' })}\n`)
    const afterMark = await hub.tail({ udid: 'SIM-1', sinceLastAction: true })
    expect(afterMark.entries.map(e => e.message)).toEqual(['m5'])

    await hub.clear('SIM-1')
    expect((await hub.tail({ udid: 'SIM-1' })).entries).toEqual([])
    await hub.dispose()
  })

  test('scans DiagnosticReports dir and respects sinceLastAction', async () => {
    const dir = await makeTempDir()
    const oldFile = join(dir, 'OldApp.ips')
    const newFile = join(dir, 'NewApp.ips')

    await writeFile(oldFile, JSON.stringify({ procName: 'OldApp', exception: { type: 'EXC_CRASH' } }))
    const past = new Date(Date.now() - 60_000)
    await utimes(oldFile, past, past)

    const hub = createIosLogHub({ exec: makeExec(), diagnosticReportsDir: dir })
    hub.markAction('SIM-1')

    await Bun.sleep(20)
    await writeFile(newFile, JSON.stringify({ procName: 'NewApp', exception: { type: 'EXC_BAD_ACCESS' } }))

    const allCrashes = await hub.tail({ udid: 'SIM-1', crashesOnly: true })
    expect(allCrashes.crashes.map(c => c.process).sort()).toEqual(['NewApp', 'OldApp'])

    const recentCrashes = await hub.tail({ udid: 'SIM-1', crashesOnly: true, sinceLastAction: true })
    expect(recentCrashes.crashes.map(c => c.process)).toEqual(['NewApp'])

    await hub.dispose()
  })
})
