import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IosBuildPhase, IosBuildStatus } from '../src/contract'
import { createIosAppController, type IosCommandExec } from '../src/host/app'
import { createIosLogHub } from '../src/host/logs'
import {
  createXcodeBuildRunner,
  detectIosProject,
  parseBundleIdFromPlist,
  parseSchemesJson,
  parseXcodeDiagnostics,
} from '../src/host/xcodebuild'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sand-ios-xcode-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

describe('parseXcodeDiagnostics', () => {
  test('parses Swift, ObjC, xcodebuild, SPM, and xctest diagnostics', () => {
    const output = [
      '/src/App/ContentView.swift:42:15: error: cannot find "foo" in scope',
      '/src/App/ContentView.swift:12:5: warning: immutable value "x" was never used',
      '/src/App/Legacy.m:18:9: error: use of undeclared identifier',
      'xcodebuild: error: Unable to find a destination matching the provided destination specifier',
      'error: package at "/tmp/pkg" is using Swift tools version 6.0',
      '/src/Tests/AuthTests.swift:27: error: -[AuthTests testLogin] : XCTAssertEqual failed: ("200") is not equal to ("401")',
      "Test Case '-[AuthTests testLogin]' failed (0.142 seconds).",
      "Test Case '-[AuthTests testLogout]' failed (0.050 seconds).",
    ].join('\n')

    const { diagnostics, testFailures } = parseXcodeDiagnostics(output)
    expect(diagnostics.some(d => d.source === 'swift' && d.severity === 'error' && d.line === 42 && d.col === 15)).toBe(true)
    expect(diagnostics.some(d => d.source === 'swift' && d.severity === 'warning' && d.line === 12)).toBe(true)
    expect(diagnostics.some(d => d.source === 'objc' && d.severity === 'error' && d.line === 18)).toBe(true)
    expect(diagnostics.some(d => d.source === 'xcodebuild' && d.message.includes('destination'))).toBe(true)
    expect(diagnostics.some(d => d.source === 'spm' && d.message.includes('Swift tools version'))).toBe(true)
    expect(testFailures).toHaveLength(2)
    expect(testFailures[0]).toMatchObject({
      suite: 'AuthTests',
      test: 'testLogin',
      file: '/src/Tests/AuthTests.swift',
      line: 27,
    })
    expect(testFailures[1]).toMatchObject({ suite: 'AuthTests', test: 'testLogout' })
  })
})

describe('project detection and plist/scheme helpers', () => {
  test('detects workspace over project over Package.swift', async () => {
    const dir = await makeTempDir()
    await writeFile(join(dir, 'Package.swift'), '// swift-tools-version:5.9')
    expect((await detectIosProject(dir))?.kind).toBe('package')

    await mkdir(join(dir, 'Demo.xcodeproj'))
    expect((await detectIosProject(dir))?.kind).toBe('project')

    await mkdir(join(dir, 'Demo.xcworkspace'))
    expect((await detectIosProject(dir))?.kind).toBe('workspace')
  })

  test('parses schemes JSON and bundle ID from XML or JSON plist', () => {
    expect(parseSchemesJson('{"workspace":{"schemes":["Demo","DemoTests"]}}')).toEqual(['Demo', 'DemoTests'])
    expect(parseSchemesJson('invalid')).toEqual([])

    const xmlPlist = '<plist><dict><key>CFBundleIdentifier</key><string>com.acme.demo</string></dict></plist>'
    expect(parseBundleIdFromPlist(xmlPlist)).toBe('com.acme.demo')
    expect(parseBundleIdFromPlist('{"CFBundleIdentifier":"com.acme.json"}')).toBe('com.acme.json')
  })
})

describe('createXcodeBuildRunner', () => {
  test('runs install_run with building -> installing -> succeeded transitions', async () => {
    const cwd = await makeTempDir()
    await mkdir(join(cwd, 'Demo.xcodeproj'))
    const appDir = join(cwd, '.sand-derived-data', 'Build', 'Products', 'Debug-iphonesimulator', 'Demo.app')
    await mkdir(appDir, { recursive: true })
    await writeFile(
      join(appDir, 'Info.plist'),
      '<plist><dict><key>CFBundleIdentifier</key><string>com.acme.demo</string></dict></plist>',
    )

    const simctlCalls: string[][] = []
    const exec: IosCommandExec = {
      async simctl(args) {
        simctlCalls.push(args)
        if (args[0] === 'launch') return { stdout: 'com.acme.demo: 7777\n', stderr: '', code: 0 }
        return { stdout: '', stderr: '', code: 0 }
      },
      async screenshot() {
        return new Uint8Array()
      },
      async run(argv) {
        if (argv.includes('-list')) {
          return { stdout: '{"project":{"schemes":["Demo"]}}', stderr: '', code: 0 }
        }
        if (argv.includes('-showBuildSettings')) {
          return { stdout: '    PRODUCT_BUNDLE_IDENTIFIER = com.acme.demo\n', stderr: '', code: 0 }
        }
        return { stdout: '** BUILD SUCCEEDED **\n', stderr: '', code: 0 }
      },
      async uiDriver() {
        return { kind: 'simctl' }
      },
      isMac() {
        return true
      },
    }

    const phases: IosBuildPhase[] = []
    const apps = createIosAppController({ exec })
    const logs = createIosLogHub({
      exec,
      diagnosticReportsDir: join(cwd, 'no-crashes'),
      spawnStream: () => ({ async stop() {} }),
    })
    const runner = createXcodeBuildRunner({
      exec,
      apps,
      logs,
      onStatus: (s: IosBuildStatus) => phases.push(s.phase),
    })

    const finalStatus = await runner.run({ cwd, action: 'install_run', udid: 'SIM-99' })
    expect(finalStatus.phase).toBe('succeeded')
    expect(finalStatus.scheme).toBe('Demo')
    expect(finalStatus.bundleId).toBe('com.acme.demo')
    expect(finalStatus.appPath).toBe(appDir)
    expect(phases).toEqual(['building', 'installing', 'succeeded'])
    expect(simctlCalls).toEqual([
      ['install', 'SIM-99', appDir],
      ['launch', 'SIM-99', 'com.acme.demo'],
    ])
    expect(runner.status(cwd)?.id).toBe(finalStatus.id)
    await logs.dispose()
  })
})
