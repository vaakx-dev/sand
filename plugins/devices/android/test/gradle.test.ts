import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildStatus } from '../src/contract'
import { createAppController, type AdbExec } from '../src/host/app'
import {
  createGradleRunner,
  findBuiltApk,
  parseApplicationId,
  parseGradleDiagnostics,
} from '../src/host/gradle'
import { createLogcatHub } from '../src/host/logcat'

function createMockAdb(): AdbExec {
  return {
    async exec(_serial, args) {
      if (args[0] === 'install') return { stdout: 'Success\n', stderr: '', exitCode: 0 }
      if (args[0] === 'shell' && args[1] === 'am') return { stdout: 'Starting: Intent\n', stderr: '', exitCode: 0 }
      if (args[0] === 'shell' && args[1] === 'monkey') return { stdout: 'Events injected: 1\n', stderr: '', exitCode: 0 }
      if (args[0] === 'shell' && args[1] === 'dumpsys') {
        return {
          stdout: '  mCurrentFocus=Window{123 u0 com.demo.notes/com.demo.notes.MainActivity}\n',
          stderr: '',
          exitCode: 0,
        }
      }
      if (args[0] === 'shell' && args[1] === 'pidof') return { stdout: '4242\n', stderr: '', exitCode: 0 }
      return { stdout: '', stderr: '', exitCode: 0 }
    },
    async execBytes() {
      return new Uint8Array()
    },
    async adbBinary() {
      return 'adb'
    },
  }
}

describe('parseGradleDiagnostics', () => {
  test('parses Kotlin, Java, XML/AAPT2, and Gradle failure blocks', () => {
    const output = [
      'e: file:///src/app/MainActivity.kt:14:9 Unresolved reference: binding',
      'w: file:///C:/proj/app/Util.kt:8:5 Variable is never used',
      'e: /src/app/Legacy.kt: (22, 13): Type mismatch: inferred type is Int',
      '/src/app/Helper.java:31: error: cannot find symbol',
      '/src/app/Helper.java:45: warning: [deprecation] oldCall() has been deprecated',
      '/src/app/res/layout/activity_main.xml:19: AAPT: error: resource drawable/missing not found.',
      '* What went wrong:',
      'Execution failed for task :app:compileDebugKotlin.',
      '> A failure occurred while executing KotlinCompile',
      '* Try:',
      '> Run with --stacktrace option',
    ].join('\n')

    const diags = parseGradleDiagnostics(output)
    expect(diags).toEqual([
      {
        file: '/src/app/MainActivity.kt',
        line: 14,
        col: 9,
        severity: 'error',
        message: 'Unresolved reference: binding',
        source: 'kotlin',
      },
      {
        file: 'C:/proj/app/Util.kt',
        line: 8,
        col: 5,
        severity: 'warning',
        message: 'Variable is never used',
        source: 'kotlin',
      },
      {
        file: '/src/app/Legacy.kt',
        line: 22,
        col: 13,
        severity: 'error',
        message: 'Type mismatch: inferred type is Int',
        source: 'kotlin',
      },
      {
        file: '/src/app/Helper.java',
        line: 31,
        severity: 'error',
        message: 'cannot find symbol',
        source: 'java',
      },
      {
        file: '/src/app/Helper.java',
        line: 45,
        severity: 'warning',
        message: '[deprecation] oldCall() has been deprecated',
        source: 'java',
      },
      {
        file: '/src/app/res/layout/activity_main.xml',
        line: 19,
        severity: 'error',
        message: 'resource drawable/missing not found.',
        source: 'xml',
      },
      {
        severity: 'error',
        message: 'Execution failed for task :app:compileDebugKotlin.\n> A failure occurred while executing KotlinCompile',
        source: 'gradle',
      },
    ])
  })

  test('falls back to FAILURE line when What went wrong block is absent', () => {
    const diags = parseGradleDiagnostics('FAILURE: Build failed with an exception.\n')
    expect(diags).toEqual([
      {
        severity: 'error',
        message: 'FAILURE: Build failed with an exception.',
        source: 'gradle',
      },
    ])
  })
})

describe('parseApplicationId', () => {
  test('extracts applicationId from Kotlin and Groovy DSL and falls back to namespace', () => {
    expect(parseApplicationId('android { defaultConfig { applicationId = "com.demo.notes" } }')).toBe('com.demo.notes')
    expect(parseApplicationId("android { defaultConfig { applicationId 'com.demo.groovy' } }")).toBe('com.demo.groovy')
    expect(parseApplicationId('android { namespace = "com.demo.fallback" }')).toBe('com.demo.fallback')
    expect(parseApplicationId('plugins { id("com.android.application") }')).toBeUndefined()
  })
})

describe('createGradleRunner', () => {
  test('emits building -> installing -> succeeded and collects post-launch crashes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sand-android-gradle-'))
    try {
      const apkDir = join(dir, 'app', 'build', 'outputs', 'apk', 'debug')
      const apkFile = join(apkDir, 'app-debug.apk')
      await Bun.write(apkFile, 'fake-apk')
      await Bun.write(
        join(dir, 'app', 'build.gradle.kts'),
        'android { defaultConfig { applicationId = "com.demo.notes" } }\n',
      )

      expect(await findBuiltApk(dir, 'app', 'debug')).toBe(apkFile)

      const adb = createMockAdb()
      const apps = createAppController({ adb })
      let emitLogChunk: ((chunk: string) => void) | undefined
      const logcat = createLogcatHub({
        adb,
        spawnLogcat(_argv, onChunk) {
          emitLogChunk = onChunk
          return { async stop() {} }
        },
      })

      const transitions: BuildStatus[] = []
      const runner = createGradleRunner({
        adb,
        apps,
        logcat,
        onStatus(status) {
          transitions.push(status)
        },
        async runProcess(argv) {
          expect(argv).toContain('--daemon')
          expect(argv).toContain('--console=plain')
          return { code: 0, stdout: 'BUILD SUCCESSFUL\n', stderr: '', timedOut: false, aborted: false }
        },
      })

      const origAct = apps.act.bind(apps)
      apps.act = async input => {
        const res = await origAct(input)
        if (input.action === 'launch' && emitLogChunk) {
          emitLogChunk(
            [
              '12-08 15:10:01.000  4242  4242 E AndroidRuntime: FATAL EXCEPTION: main',
              '12-08 15:10:01.001  4242  4242 E AndroidRuntime: Process: com.demo.notes, PID: 4242',
              '12-08 15:10:01.002  4242  4242 E AndroidRuntime: java.lang.IllegalStateException: boom',
              '',
            ].join('\n'),
          )
        }
        return res
      }

      const final = await runner.run({
        cwd: dir,
        action: 'install_run',
        serial: 'emulator-5554',
      })

      expect(transitions.map(item => item.phase)).toEqual(['building', 'installing', 'succeeded'])
      expect(final.phase).toBe('succeeded')
      expect(final.apkPath).toBe(apkFile)
      expect(final.packageName).toBe('com.demo.notes')
      expect(final.crashes?.length).toBe(1)
      expect(final.crashes?.[0]?.summary).toContain('IllegalStateException: boom')
      expect(runner.status(dir)?.id).toBe(final.id)
      await logcat.dispose()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('emits failed status with parsed diagnostics when Gradle fails', async () => {
    const adb = createMockAdb()
    const apps = createAppController({ adb })
    const logcat = createLogcatHub({ adb })
    const phases: string[] = []

    const runner = createGradleRunner({
      adb,
      apps,
      logcat,
      onStatus(status) {
        phases.push(status.phase)
      },
      async runProcess() {
        return {
          code: 1,
          stdout: 'e: file:///app/Main.kt:10:2 Unresolved reference: foo\n',
          stderr: '',
          timedOut: false,
          aborted: false,
        }
      },
    })

    const result = await runner.run({ cwd: '/tmp/demo', action: 'build' })
    expect(phases).toEqual(['building', 'failed'])
    expect(result.phase).toBe('failed')
    expect(result.diagnostics.length).toBe(1)
    expect(result.diagnostics[0]?.source).toBe('kotlin')
    await logcat.dispose()
  })
})
