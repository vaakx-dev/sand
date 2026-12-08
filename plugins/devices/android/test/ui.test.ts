import { describe, expect, test } from 'bun:test'
import { createAppController, type AdbExec } from '../src/host/app'
import { createUiDriver, parseUiHierarchy } from '../src/host/ui'

const SCREEN = { width: 1080, height: 2400 }

const SAMPLE_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" clickable="false" scrollable="false" enabled="true">
    <node class="android.widget.LinearLayout" package="com.demo.app" bounds="[0,0][1080,2400]" clickable="false" scrollable="false" enabled="true">
      <node class="android.widget.TextView" text="Welcome &amp; Hello" bounds="[40,100][500,180]" clickable="false" enabled="true" />
      <node class="android.widget.EditText" resource-id="com.demo.app:id/email" content-desc="Email input" bounds="[40,220][1040,340]" clickable="true" focused="true" enabled="true" />
      <node class="android.widget.Button" text="Sign In" resource-id="com.demo.app:id/sign_in" bounds="[40,400][1040,520]" clickable="true" enabled="true" />
      <node class="android.widget.Button" text="ZeroSize" bounds="[100,100][100,100]" clickable="true" enabled="true" />
      <node class="android.widget.Button" text="Offscreen" bounds="[0,2500][500,2600]" clickable="true" enabled="true" />
    </node>
  </node>
</hierarchy>`

const WEBVIEW_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node class="android.webkit.WebView" package="com.demo.web" bounds="[0,100][1080,2300]" clickable="true" scrollable="true" enabled="true" />
</hierarchy>`

function makePngBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return bytes
}

describe('parseUiHierarchy', () => {
  test('assigns compact refs, decodes entities, and drops wrappers, zero-size, and offscreen nodes', () => {
    const snap = parseUiHierarchy(SAMPLE_XML, 'emulator-5554', SCREEN, {
      packageName: 'com.demo.app',
      activity: '.LoginActivity',
    })

    expect(snap.sparse).toBe(false)
    expect(snap.packageName).toBe('com.demo.app')
    expect(snap.activity).toBe('.LoginActivity')
    expect(snap.nodes.map(node => [node.ref, node.role, node.text ?? node.contentDesc])).toEqual([
      ['@e1', 'text', 'Welcome & Hello'],
      ['@e2', 'textbox', 'Email input'],
      ['@e3', 'button', 'Sign In'],
    ])
    expect(snap.nodes[1]?.editable).toBe(true)
    expect(snap.nodes[1]?.focused).toBe(true)
    expect(snap.nodes[2]?.clickable).toBe(true)
  })

  test('marks WebView-dominated screens as sparse', () => {
    const snap = parseUiHierarchy(WEBVIEW_XML, 'emulator-5554', SCREEN)
    expect(snap.sparse).toBe(true)
    expect(snap.nodes.length).toBe(1)
    expect(snap.nodes[0]?.role).toBe('webview')
  })
})

describe('createUiDriver', () => {
  test('falls back to /sdcard/sand_ui.xml when /dev/tty is empty and taps cached ref center', async () => {
    const calls: string[][] = []
    const adb: AdbExec = {
      async exec(_serial, args) {
        calls.push(args)
        if (args.join(' ') === 'shell wm size') return { stdout: 'Physical size: 1080x2400\n', stderr: '', exitCode: 0 }
        if (args[1] === 'dumpsys') {
          return { stdout: 'mCurrentFocus=Window{1 u0 com.demo.app/.LoginActivity}\n', stderr: '', exitCode: 0 }
        }
        if (args.join(' ') === 'shell uiautomator dump /dev/tty') return { stdout: '', stderr: '', exitCode: 0 }
        if (args.join(' ') === 'shell cat /sdcard/sand_ui.xml') return { stdout: SAMPLE_XML, stderr: '', exitCode: 0 }
        return { stdout: '', stderr: '', exitCode: 0 }
      },
      async execBytes() {
        return makePngBytes(1080, 2400)
      },
      async adbBinary() {
        return 'adb'
      },
    }

    const apps = createAppController({ adb })
    const driver = createUiDriver({ adb, apps, settleMs: 0, pollMs: 5 })
    const snap = await driver.snapshot('emulator-5554')
    expect(snap.nodes.length).toBe(3)
    expect(calls.some(call => call.join(' ') === 'shell rm -f /sdcard/sand_ui.xml')).toBe(true)

    const tapped = await driver.act({ serial: 'emulator-5554', action: 'tap', ref: '@e3' })
    expect(tapped.ok).toBe(true)
    expect(calls.some(call => call.join(' ') === 'shell input tap 540 460')).toBe(true)

    const shot = await driver.act({ serial: 'emulator-5554', action: 'screenshot', annotate: true })
    expect(shot.ok).toBe(true)
    expect(shot.width).toBe(1080)
    expect(shot.height).toBe(2400)
    expect(shot.snapshot?.nodes.length).toBe(3)
  })

  test('scroll_until finds item after scrolling and stops early when screen stops changing', async () => {
    const pages = [
      '<hierarchy><node class="android.widget.TextView" text="Item 1" bounds="[0,100][500,200]" enabled="true" /></hierarchy>',
      '<hierarchy><node class="android.widget.TextView" text="Item 2" bounds="[0,100][500,200]" enabled="true" /></hierarchy>',
      '<hierarchy><node class="android.widget.TextView" text="Target Item" bounds="[0,100][500,200]" enabled="true" /></hierarchy>',
    ]
    let pageIndex = 0
    const adb: AdbExec = {
      async exec(_serial, args) {
        if (args.join(' ') === 'shell wm size') return { stdout: 'Physical size: 1080x2400\n', stderr: '', exitCode: 0 }
        if (args[1] === 'dumpsys') return { stdout: '', stderr: '', exitCode: 0 }
        if (args[2] === 'dump') return { stdout: pages[Math.min(pageIndex, pages.length - 1)] ?? '', stderr: '', exitCode: 0 }
        if (args[1] === 'input' && args[2] === 'swipe') {
          pageIndex += 1
          return { stdout: '', stderr: '', exitCode: 0 }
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

    const driver = createUiDriver({ adb, apps: createAppController({ adb }), settleMs: 0, pollMs: 5 })
    const found = await driver.act({
      serial: 'emulator-5554',
      action: 'scroll_until',
      match: 'Target Item',
      direction: 'down',
      maxScrolls: 5,
    })
    expect(found.ok).toBe(true)
    expect(found.matched?.text).toBe('Target Item')

    const missing = await driver.act({
      serial: 'emulator-5554',
      action: 'scroll_until',
      match: 'Does Not Exist',
      maxScrolls: 5,
    })
    expect(missing.ok).toBe(false)
    expect(missing.detail).toContain('Reached end of scroll')
  })

  test('wait supports present, absent, and stable modes', async () => {
    const frames = [
      '<hierarchy><node class="android.widget.TextView" text="Loading" bounds="[0,100][400,200]" enabled="true" /></hierarchy>',
      '<hierarchy><node class="android.widget.TextView" text="Ready" bounds="[0,100][400,200]" enabled="true" /></hierarchy>',
      '<hierarchy><node class="android.widget.TextView" text="Ready" bounds="[0,100][400,200]" enabled="true" /></hierarchy>',
    ]
    let frame = 0
    const adb: AdbExec = {
      async exec(_serial, args) {
        if (args.join(' ') === 'shell wm size') return { stdout: 'Physical size: 1080x2400\n', stderr: '', exitCode: 0 }
        if (args[1] === 'dumpsys') return { stdout: '', stderr: '', exitCode: 0 }
        if (args[2] === 'dump') {
          const xml = frames[Math.min(frame, frames.length - 1)] ?? ''
          frame += 1
          return { stdout: xml, stderr: '', exitCode: 0 }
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

    const driver = createUiDriver({ adb, apps: createAppController({ adb }), settleMs: 0, pollMs: 5 })

    const present = await driver.act({
      serial: 'emulator-5554',
      action: 'wait',
      mode: 'present',
      match: 'Ready',
      timeoutMs: 500,
    })
    expect(present.ok).toBe(true)
    expect(present.matched?.text).toBe('Ready')

    const absent = await driver.act({
      serial: 'emulator-5554',
      action: 'wait',
      mode: 'absent',
      match: 'Loading',
      timeoutMs: 500,
    })
    expect(absent.ok).toBe(true)

    frame = 0
    const stable = await driver.act({
      serial: 'emulator-5554',
      action: 'wait',
      mode: 'stable',
      timeoutMs: 500,
    })
    expect(stable.ok).toBe(true)
    expect(stable.snapshot?.nodes[0]?.text).toBe('Ready')
  })
})
