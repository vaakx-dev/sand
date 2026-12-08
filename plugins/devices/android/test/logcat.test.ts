import { describe, expect, test } from 'bun:test'
import type { LogEntry } from '../src/contract'
import type { AdbExec } from '../src/host/app'
import { createLogcatHub, extractCrashes, parseLogcatLine } from '../src/host/logcat'

function parseLines(lines: string[]): LogEntry[] {
  const entries: LogEntry[] = []
  let seq = 1
  for (const line of lines) {
    const parsed = parseLogcatLine(line, seq)
    if (parsed) {
      entries.push(parsed)
      seq += 1
    }
  }
  return entries
}

describe('parseLogcatLine', () => {
  test('parses valid threadtime lines and ignores headers', () => {
    expect(parseLogcatLine('--------- beginning of main', 1)).toBeUndefined()

    const parsed = parseLogcatLine('12-08 15:10:01.234  1234  5678 E AndroidRuntime: FATAL EXCEPTION: main', 7)
    expect(parsed).toEqual({
      seq: 7,
      ts: '12-08 15:10:01.234',
      pid: 1234,
      tid: 5678,
      level: 'E',
      tag: 'AndroidRuntime',
      message: 'FATAL EXCEPTION: main',
    })
  })
})

describe('extractCrashes', () => {
  test('extracts fatal Java/Kotlin crash, ANR, and native tombstone', () => {
    const entries = parseLines([
      '12-08 15:10:01.100  2000  2000 E AndroidRuntime: FATAL EXCEPTION: main',
      '12-08 15:10:01.101  2000  2000 E AndroidRuntime: Process: com.demo.shop, PID: 2000',
      '12-08 15:10:01.102  2000  2000 E AndroidRuntime: java.lang.NullPointerException: cart was null',
      '12-08 15:10:01.103  2000  2000 E AndroidRuntime: \tat com.demo.shop.CartKt.checkout(Cart.kt:42)',
      '12-08 15:10:05.000   500   520 E ActivityManager: ANR in com.demo.shop (com.demo.shop/.MainActivity)',
      '12-08 15:10:05.001   500   520 E ActivityManager: PID: 2000',
      '12-08 15:10:05.002   500   520 E ActivityManager: Reason: Input dispatching timed out',
      '12-08 15:10:05.003   500   520 I ActivityManager: Displayed com.android.launcher/.Launcher',
      '12-08 15:10:09.000   999   999 F DEBUG   : *** *** *** *** *** *** *** *** *** *** *** *** *** *** *** ***',
      '12-08 15:10:09.001   999   999 F DEBUG   : pid: 3100, tid: 3105, name: RenderThread  >>> com.demo.game <<<',
      '12-08 15:10:09.002   999   999 F DEBUG   : signal 11 (SIGSEGV), code 1 (SEGV_MAPERR), fault addr 0x0',
      '12-08 15:10:09.003   999   999 F DEBUG   :     #00 pc 00001234  /data/app/libgame.so',
    ])

    const crashes = extractCrashes(entries)
    expect(crashes.length).toBe(3)

    expect(crashes[0]).toMatchObject({
      kind: 'fatal',
      packageName: 'com.demo.shop',
      pid: 2000,
      summary: 'java.lang.NullPointerException: cart was null',
    })
    expect(crashes[0]?.stack.length).toBe(4)

    expect(crashes[1]).toMatchObject({
      kind: 'anr',
      packageName: 'com.demo.shop',
      pid: 2000,
      summary: 'ANR in com.demo.shop: Input dispatching timed out',
    })
    expect(crashes[1]?.stack.length).toBe(3)

    expect(crashes[2]).toMatchObject({
      kind: 'native',
      packageName: 'com.demo.game',
      pid: 3100,
    })
    expect(crashes[2]?.summary).toContain('signal 11 (SIGSEGV)')
    expect(crashes[2]?.stack.length).toBe(4)
  })
})

describe('createLogcatHub', () => {
  test('evicts oldest entries beyond maxBuffer, filters by level/tag/pid, and respects sinceLastAction', async () => {
    const adb: AdbExec = {
      async exec(_serial, args) {
        if (args[1] === 'pidof' && args[2] === 'com.demo.app') {
          return { stdout: '777\n', stderr: '', exitCode: 0 }
        }
        return { stdout: '', stderr: '', exitCode: 0 }
      },
      async execBytes() {
        return new Uint8Array()
      },
      async adbBinary() {
        return 'adb'
      },
    }

    let pushChunk: ((chunk: string) => void) | undefined
    let stopped = false
    const hub = createLogcatHub({
      adb,
      maxBuffer: 4,
      spawnLogcat(_argv, onChunk) {
        pushChunk = onChunk
        return {
          async stop() {
            stopped = true
          },
        }
      },
    })

    await hub.ensureRunning('emulator-5554')
    pushChunk?.(
      [
        '12-08 15:00:01.000   777   777 D MyTag: first',
        '12-08 15:00:02.000   777   777 I MyTag: second',
        '12-08 15:00:03.000   888   888 W Other: third',
        '12-08 15:00:04.000   777   777 E MyTag: fourth',
        '12-08 15:00:05.000   777   777 W MyTag: fifth',
        '',
      ].join('\n'),
    )

    const all = await hub.tail({ serial: 'emulator-5554' })
    expect(all.entries.map(entry => entry.message)).toEqual(['second', 'third', 'fourth', 'fifth'])

    const filtered = await hub.tail({
      serial: 'emulator-5554',
      packageName: 'com.demo.app',
      tag: 'MyTag',
      level: 'W',
    })
    expect(filtered.entries.map(entry => entry.message)).toEqual(['fourth', 'fifth'])

    hub.markAction('emulator-5554')
    pushChunk?.('12-08 15:00:06.000   777   777 I MyTag: after-action\n')

    const since = await hub.tail({ serial: 'emulator-5554', sinceLastAction: true })
    expect(since.entries.map(entry => entry.message)).toEqual(['after-action'])

    await hub.dispose()
    expect(stopped).toBe(true)
  })
})
