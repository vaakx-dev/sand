import type { AndroidKey, ForegroundApp, ScreenSize, UiActionResult, UiBounds, UiNode, UiSnapshot } from '../contract'
import type { AdbExec, AppController } from './app'

type UiActionKind = 'tap' | 'fill' | 'long_press' | 'swipe' | 'scroll_until' | 'key' | 'wait' | 'screenshot'
type SwipeDirection = 'up' | 'down' | 'left' | 'right'
type WaitMode = 'stable' | 'present' | 'absent'

interface UiActionInput {
  serial: string
  action: UiActionKind
  ref?: string
  x?: number
  y?: number
  x2?: number
  y2?: number
  text?: string
  clear?: boolean
  direction?: SwipeDirection
  match?: string
  maxScrolls?: number
  key?: AndroidKey
  mode?: WaitMode
  timeoutMs?: number
  durationMs?: number
  annotate?: boolean
  maxWidth?: number
}

interface UiDriverOptions {
  adb: AdbExec
  apps: AppController
  onMutation?: (serial: string) => void
  settleMs?: number
  pollMs?: number
}

interface UiDriver {
  snapshot(serial: string): Promise<UiSnapshot>
  act(input: UiActionInput): Promise<UiActionResult>
}

interface Point {
  x: number
  y: number
}

const DEFAULT_SCREEN: ScreenSize = { width: 1080, height: 2400 }
const DEFAULT_SETTLE_MS = 350
const DEFAULT_POLL_MS = 250
const DEFAULT_WAIT_TIMEOUT_MS = 5000
const DEFAULT_LONG_PRESS_MS = 800
const DEFAULT_SWIPE_MS = 300
const DEFAULT_MAX_SCROLLS = 10
const FALLBACK_DUMP_PATH = '/sdcard/sand_ui.xml'
const OPAQUE_AREA_RATIO = 0.35

const NODE_TAG = /<node\s+([^>]*?)\/?>/g
const ATTR_PAIR = /([a-zA-Z0-9_-]+)="([^"]*)"/g
const BOUNDS_EXPR = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/
const OVERRIDE_SIZE = /Override size:\s*(\d+)x(\d+)/
const PHYSICAL_SIZE = /Physical size:\s*(\d+)x(\d+)/
const OPAQUE_SURFACE_CLASS = /(?:WebView|SurfaceView|TextureView|GLSurfaceView)$/
const EDITABLE_CLASS = /(?:EditText|AutoCompleteTextView|TextInputEditText|SearchView)$/
const SHELL_ESCAPE_CHARS = /([\\'"`$!&|;()<>?*[\]{}~#])/g

const KEY_CODES: Record<Exclude<AndroidKey, 'rotate'>, number> = {
  back: 4,
  home: 3,
  recents: 187,
  power: 26,
  volume_up: 24,
  volume_down: 25,
  enter: 66,
  delete: 67,
  tab: 61,
  escape: 111,
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  ATTR_PAIR.lastIndex = 0
  for (let match = ATTR_PAIR.exec(raw); match !== null; match = ATTR_PAIR.exec(raw)) {
    const key = match[1]
    const value = match[2]
    if (key !== undefined && value !== undefined) attrs[key] = decodeXmlEntities(value)
  }
  return attrs
}

function parseBounds(value?: string): UiBounds | undefined {
  if (!value) return undefined
  const match = BOUNDS_EXPR.exec(value)
  if (!match) return undefined
  return {
    left: Number(match[1]),
    top: Number(match[2]),
    right: Number(match[3]),
    bottom: Number(match[4]),
  }
}

function isVisibleOnScreen(bounds: UiBounds, screen: ScreenSize): boolean {
  if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) return false
  if (bounds.right <= 0 || bounds.bottom <= 0) return false
  if (bounds.left >= screen.width || bounds.top >= screen.height) return false
  return true
}

function inferRole(className: string | undefined, clickable: boolean, scrollable: boolean, editable: boolean): string {
  if (editable) return 'textbox'
  const shortName = className ? className.slice(className.lastIndexOf('.') + 1) : ''
  if (/(?:ImageButton|FloatingActionButton|Button)$/.test(shortName)) return 'button'
  if (/CheckBox$/.test(shortName)) return 'checkbox'
  if (/(?:Switch|ToggleButton)$/.test(shortName)) return 'switch'
  if (/RadioButton$/.test(shortName)) return 'radio'
  if (/WebView$/.test(shortName)) return 'webview'
  if (/(?:RecyclerView|ListView|ScrollView|ViewPager)$/.test(shortName)) return 'scroll'
  if (/ImageView$/.test(shortName)) return 'image'
  if (/TextView$/.test(shortName)) return 'text'
  if (/Tab/.test(shortName)) return 'tab'
  if (/SeekBar$/.test(shortName)) return 'slider'
  if (/ProgressBar$/.test(shortName)) return 'progress'
  if (clickable) return 'button'
  if (scrollable) return 'scroll'
  return shortName ? shortName.toLowerCase() : 'view'
}

function parseUiHierarchy(
  xml: string,
  serial: string,
  screen: ScreenSize,
  foreground?: ForegroundApp,
): UiSnapshot {
  const nodes: UiNode[] = []
  let inferredPackage: string | undefined
  let hasOpaqueSurface = false
  const screenArea = Math.max(1, screen.width * screen.height)

  NODE_TAG.lastIndex = 0
  for (let match = NODE_TAG.exec(xml); match !== null; match = NODE_TAG.exec(xml)) {
    const rawAttrs = match[1]
    if (!rawAttrs) continue
    const attrs = parseAttributes(rawAttrs)
    if (!inferredPackage && attrs.package) inferredPackage = attrs.package

    const bounds = parseBounds(attrs.bounds)
    if (!bounds || !isVisibleOnScreen(bounds, screen)) continue

    const className = attrs.class || undefined
    if (className && OPAQUE_SURFACE_CLASS.test(className)) {
      const nodeArea = (bounds.right - bounds.left) * (bounds.bottom - bounds.top)
      if (nodeArea / screenArea >= OPAQUE_AREA_RATIO) hasOpaqueSurface = true
    }

    const clickable = attrs.clickable === 'true' || attrs['long-clickable'] === 'true'
    const scrollable = attrs.scrollable === 'true'
    const checkable = attrs.checkable === 'true'
    const checked = attrs.checked === 'true'
    const enabled = attrs.enabled !== 'false'
    const focused = attrs.focused === 'true'
    const editable = Boolean(className && EDITABLE_CLASS.test(className))
    const text = attrs.text?.trim() || undefined
    const contentDesc = attrs['content-desc']?.trim() || undefined
    const resourceId = attrs['resource-id']?.trim() || undefined

    const isSemantic =
      clickable || scrollable || checkable || editable || focused || Boolean(text) || Boolean(contentDesc)
    if (!isSemantic) continue

    const ref = `@e${nodes.length + 1}`
    const role = inferRole(className, clickable, scrollable, editable)
    nodes.push({
      ref,
      role,
      ...(text ? { text } : {}),
      ...(contentDesc ? { contentDesc } : {}),
      ...(resourceId ? { resourceId } : {}),
      ...(className ? { className } : {}),
      ...(clickable ? { clickable: true } : {}),
      ...(editable ? { editable: true } : {}),
      ...(scrollable ? { scrollable: true } : {}),
      ...(checkable ? { checked } : {}),
      ...(!enabled ? { enabled: false } : {}),
      ...(focused ? { focused: true } : {}),
      bounds,
    })
  }

  const meaningfulNodes = nodes.filter(node => node.role !== 'webview' && node.role !== 'scroll')
  const sparse = nodes.length <= 2 || (hasOpaqueSurface && meaningfulNodes.length <= 3)

  return {
    serial,
    width: screen.width,
    height: screen.height,
    packageName: foreground?.packageName ?? inferredPackage,
    activity: foreground?.activity,
    nodes,
    sparse,
    capturedAt: Date.now(),
  }
}

function extractHierarchyXml(output: string): string | undefined {
  const start = output.indexOf('<hierarchy')
  if (start === -1) return undefined
  const end = output.lastIndexOf('</hierarchy>')
  if (end === -1) return output.slice(start)
  return output.slice(start, end + '</hierarchy>'.length)
}

function parseScreenSize(output: string): ScreenSize {
  const override = OVERRIDE_SIZE.exec(output)
  if (override) return { width: Number(override[1]), height: Number(override[2]) }
  const physical = PHYSICAL_SIZE.exec(output)
  if (physical) return { width: Number(physical[1]), height: Number(physical[2]) }
  return DEFAULT_SCREEN
}

function parsePngDimensions(bytes: Uint8Array): ScreenSize | undefined {
  if (bytes.length < 24) return undefined
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  if (width === 0 || height === 0) return undefined
  return { width, height }
}

function boundsCenter(bounds: UiBounds): Point {
  return {
    x: Math.round((bounds.left + bounds.right) / 2),
    y: Math.round((bounds.top + bounds.bottom) / 2),
  }
}

function swipeEndpoints(direction: SwipeDirection, screen: ScreenSize): { x1: number; y1: number; x2: number; y2: number } {
  const cx = Math.round(screen.width / 2)
  const cy = Math.round(screen.height / 2)
  const topY = Math.round(screen.height * 0.25)
  const bottomY = Math.round(screen.height * 0.75)
  const leftX = Math.round(screen.width * 0.2)
  const rightX = Math.round(screen.width * 0.8)

  switch (direction) {
    case 'down':
      return { x1: cx, y1: bottomY, x2: cx, y2: topY }
    case 'up':
      return { x1: cx, y1: topY, x2: cx, y2: bottomY }
    case 'left':
      return { x1: rightX, y1: cy, x2: leftX, y2: cy }
    case 'right':
      return { x1: leftX, y1: cy, x2: rightX, y2: cy }
  }
}

function findMatchingNode(nodes: UiNode[], query: string): UiNode | undefined {
  const needle = query.toLowerCase()
  return nodes.find(
    node =>
      node.text?.toLowerCase().includes(needle) ||
      node.contentDesc?.toLowerCase().includes(needle) ||
      node.resourceId?.toLowerCase().includes(needle),
  )
}

function snapshotSignature(snap: UiSnapshot): string {
  return snap.nodes
    .map(
      node =>
        `${node.role}|${node.text ?? ''}|${node.contentDesc ?? ''}|${node.resourceId ?? ''}|${node.bounds.left},${node.bounds.top},${node.bounds.right},${node.bounds.bottom}`,
    )
    .join('\n')
}

function encodeShellInputText(text: string): string {
  return text.replace(SHELL_ESCAPE_CHARS, '\\$1').replaceAll(' ', '%s')
}

function createUiDriver({
  adb,
  apps,
  onMutation,
  settleMs = DEFAULT_SETTLE_MS,
  pollMs = DEFAULT_POLL_MS,
}: UiDriverOptions): UiDriver {
  const refCache = new Map<string, Map<string, UiNode>>()
  const screenCache = new Map<string, ScreenSize>()

  async function screenSize(serial: string): Promise<ScreenSize> {
    const cached = screenCache.get(serial)
    if (cached) return cached
    const result = await adb.exec(serial, ['shell', 'wm', 'size'])
    const parsed = result.exitCode === 0 ? parseScreenSize(result.stdout) : DEFAULT_SCREEN
    screenCache.set(serial, parsed)
    return parsed
  }

  async function dumpHierarchy(serial: string): Promise<string> {
    const direct = await adb.exec(serial, ['shell', 'uiautomator', 'dump', '/dev/tty'])
    const directXml = extractHierarchyXml(direct.stdout)
    if (directXml) return directXml

    await adb.exec(serial, ['shell', 'uiautomator', 'dump', FALLBACK_DUMP_PATH])
    try {
      const read = await adb.exec(serial, ['shell', 'cat', FALLBACK_DUMP_PATH])
      return extractHierarchyXml(read.stdout) ?? ''
    } finally {
      await adb.exec(serial, ['shell', 'rm', '-f', FALLBACK_DUMP_PATH])
    }
  }

  async function snapshot(serial: string): Promise<UiSnapshot> {
    const [screen, foreground, xml] = await Promise.all([
      screenSize(serial),
      apps.foreground(serial),
      dumpHierarchy(serial),
    ])
    const snap = parseUiHierarchy(xml, serial, screen, foreground)
    const map = new Map<string, UiNode>()
    for (const node of snap.nodes) map.set(node.ref, node)
    refCache.set(serial, map)
    return snap
  }

  async function resolvePoint(serial: string, ref?: string, x?: number, y?: number): Promise<{ point?: Point; error?: string }> {
    if (ref) {
      let node = refCache.get(serial)?.get(ref)
      if (!node) {
        await snapshot(serial)
        node = refCache.get(serial)?.get(ref)
      }
      if (!node) return { error: `Unknown ref ${ref}` }
      return { point: boundsCenter(node.bounds) }
    }
    if (x !== undefined && y !== undefined) {
      return { point: { x: Math.round(x), y: Math.round(y) } }
    }
    return { error: 'Either ref or x and y coordinates are required' }
  }

  async function settle(serial: string): Promise<void> {
    onMutation?.(serial)
    if (settleMs > 0) await Bun.sleep(settleMs)
  }

  async function tap(input: UiActionInput): Promise<UiActionResult> {
    const resolved = await resolvePoint(input.serial, input.ref, input.x, input.y)
    if (!resolved.point) return { ok: false, detail: resolved.error }
    const result = await adb.exec(input.serial, [
      'shell',
      'input',
      'tap',
      String(resolved.point.x),
      String(resolved.point.y),
    ])
    if (result.exitCode !== 0) return { ok: false, detail: result.stderr || result.stdout }
    await settle(input.serial)
    return { ok: true, snapshot: await snapshot(input.serial) }
  }

  async function fill(input: UiActionInput): Promise<UiActionResult> {
    if (input.text === undefined) return { ok: false, detail: 'text is required for fill' }
    if (input.ref || (input.x !== undefined && input.y !== undefined)) {
      const resolved = await resolvePoint(input.serial, input.ref, input.x, input.y)
      if (!resolved.point) return { ok: false, detail: resolved.error }
      const tapRes = await adb.exec(input.serial, [
        'shell',
        'input',
        'tap',
        String(resolved.point.x),
        String(resolved.point.y),
      ])
      if (tapRes.exitCode !== 0) return { ok: false, detail: tapRes.stderr || tapRes.stdout }
    }
    if (input.clear) {
      await adb.exec(input.serial, ['shell', 'input', 'keyevent', '123'])
      await adb.exec(input.serial, ['shell', 'input', 'keyevent', '--longpress', '67', '67', '67', '67', '67'])
    }
    const lines = input.text.split('\n')
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex] ?? ''
      if (line.length > 0) {
        const res = await adb.exec(input.serial, ['shell', 'input', 'text', encodeShellInputText(line)])
        if (res.exitCode !== 0) return { ok: false, detail: res.stderr || res.stdout }
      }
      if (lineIndex < lines.length - 1) {
        await adb.exec(input.serial, ['shell', 'input', 'keyevent', String(KEY_CODES.enter)])
      }
    }
    await settle(input.serial)
    return { ok: true, snapshot: await snapshot(input.serial) }
  }

  async function longPress(input: UiActionInput): Promise<UiActionResult> {
    const resolved = await resolvePoint(input.serial, input.ref, input.x, input.y)
    if (!resolved.point) return { ok: false, detail: resolved.error }
    const duration = input.durationMs ?? DEFAULT_LONG_PRESS_MS
    const { x, y } = resolved.point
    const result = await adb.exec(input.serial, [
      'shell',
      'input',
      'swipe',
      String(x),
      String(y),
      String(x),
      String(y),
      String(duration),
    ])
    if (result.exitCode !== 0) return { ok: false, detail: result.stderr || result.stdout }
    await settle(input.serial)
    return { ok: true, snapshot: await snapshot(input.serial) }
  }

  async function performSwipe(serial: string, input: UiActionInput): Promise<{ ok: boolean; detail?: string }> {
    const duration = input.durationMs ?? DEFAULT_SWIPE_MS
    let coords: { x1: number; y1: number; x2: number; y2: number }
    if (input.direction) {
      coords = swipeEndpoints(input.direction, await screenSize(serial))
    } else if (
      input.x !== undefined &&
      input.y !== undefined &&
      input.x2 !== undefined &&
      input.y2 !== undefined
    ) {
      coords = {
        x1: Math.round(input.x),
        y1: Math.round(input.y),
        x2: Math.round(input.x2),
        y2: Math.round(input.y2),
      }
    } else {
      return { ok: false, detail: 'Either direction or x, y, x2, y2 are required for swipe' }
    }
    const result = await adb.exec(serial, [
      'shell',
      'input',
      'swipe',
      String(coords.x1),
      String(coords.y1),
      String(coords.x2),
      String(coords.y2),
      String(duration),
    ])
    if (result.exitCode !== 0) return { ok: false, detail: result.stderr || result.stdout }
    await settle(serial)
    return { ok: true }
  }

  async function swipe(input: UiActionInput): Promise<UiActionResult> {
    const moved = await performSwipe(input.serial, input)
    if (!moved.ok) return moved
    return { ok: true, snapshot: await snapshot(input.serial) }
  }

  async function scrollUntil(input: UiActionInput): Promise<UiActionResult> {
    if (!input.match) return { ok: false, detail: 'match is required for scroll_until' }
    const direction = input.direction ?? 'down'
    const maxScrolls = input.maxScrolls ?? DEFAULT_MAX_SCROLLS
    let prevSignature: string | undefined

    for (let step = 0; step < maxScrolls; step += 1) {
      const snap = await snapshot(input.serial)
      const matched = findMatchingNode(snap.nodes, input.match)
      if (matched) return { ok: true, snapshot: snap, matched }

      const sig = snapshotSignature(snap)
      if (prevSignature !== undefined && sig === prevSignature) {
        return { ok: false, detail: `Reached end of scroll without matching "${input.match}"`, snapshot: snap }
      }
      prevSignature = sig

      const moved = await performSwipe(input.serial, { ...input, direction })
      if (!moved.ok) return { ok: false, detail: moved.detail, snapshot: snap }
    }

    const finalSnap = await snapshot(input.serial)
    const matched = findMatchingNode(finalSnap.nodes, input.match)
    if (matched) return { ok: true, snapshot: finalSnap, matched }
    return { ok: false, detail: `Did not find "${input.match}" within ${maxScrolls} scrolls`, snapshot: finalSnap }
  }

  async function rotateDevice(serial: string): Promise<UiActionResult> {
    const current = await adb.exec(serial, ['shell', 'settings', 'get', 'system', 'user_rotation'])
    const quadrant = Number.parseInt(current.stdout.trim(), 10)
    const nextQuadrant = Number.isNaN(quadrant) ? 1 : (quadrant + 1) % 4
    const degrees = (nextQuadrant * 90) as 0 | 90 | 180 | 270
    const res = await apps.act({ serial, action: 'device_settings', settings: { rotation: degrees } })
    if (!res.ok) return { ok: false, detail: res.detail }
    screenCache.delete(serial)
    await settle(serial)
    return { ok: true, snapshot: await snapshot(serial) }
  }

  async function pressKey(input: UiActionInput): Promise<UiActionResult> {
    if (!input.key) return { ok: false, detail: 'key is required for key action' }
    if (input.key === 'rotate') return rotateDevice(input.serial)
    const code = KEY_CODES[input.key]
    const result = await adb.exec(input.serial, ['shell', 'input', 'keyevent', String(code)])
    if (result.exitCode !== 0) return { ok: false, detail: result.stderr || result.stdout }
    await settle(input.serial)
    return { ok: true, snapshot: await snapshot(input.serial) }
  }

  async function waitForUi(input: UiActionInput): Promise<UiActionResult> {
    const mode = input.mode ?? 'stable'
    if ((mode === 'present' || mode === 'absent') && !input.match) {
      return { ok: false, detail: `match is required for wait mode "${mode}"` }
    }
    const deadline = Date.now() + (input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
    let prevSignature: string | undefined
    let lastSnap: UiSnapshot | undefined

    while (true) {
      const snap = await snapshot(input.serial)
      lastSnap = snap
      if (mode === 'present' && input.match) {
        const matched = findMatchingNode(snap.nodes, input.match)
        if (matched) return { ok: true, snapshot: snap, matched }
      } else if (mode === 'absent' && input.match) {
        const matched = findMatchingNode(snap.nodes, input.match)
        if (!matched) return { ok: true, snapshot: snap }
      } else if (mode === 'stable') {
        const sig = snapshotSignature(snap)
        if (prevSignature !== undefined && sig === prevSignature) {
          return { ok: true, snapshot: snap }
        }
        prevSignature = sig
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        return { ok: false, detail: `Timed out waiting for UI to be ${mode}`, snapshot: lastSnap }
      }
      await Bun.sleep(Math.min(pollMs, remaining))
    }
  }

  async function screenshot(input: UiActionInput): Promise<UiActionResult> {
    const bytes = await adb.execBytes(input.serial, ['exec-out', 'screencap', '-p'])
    const dimensions = parsePngDimensions(bytes) ?? (await screenSize(input.serial))
    const imageBase64 = Buffer.from(bytes).toString('base64')
    const snap = input.annotate ? await snapshot(input.serial) : undefined
    return {
      ok: true,
      imageBase64,
      mimeType: 'image/png',
      width: dimensions.width,
      height: dimensions.height,
      ...(snap ? { snapshot: snap } : {}),
    }
  }

  async function act(input: UiActionInput): Promise<UiActionResult> {
    switch (input.action) {
      case 'tap':
        return tap(input)
      case 'fill':
        return fill(input)
      case 'long_press':
        return longPress(input)
      case 'swipe':
        return swipe(input)
      case 'scroll_until':
        return scrollUntil(input)
      case 'key':
        return pressKey(input)
      case 'wait':
        return waitForUi(input)
      case 'screenshot':
        return screenshot(input)
    }
  }

  return { snapshot, act }
}

export {
  createUiDriver,
  parseUiHierarchy,
  type SwipeDirection,
  type UiActionInput,
  type UiActionKind,
  type UiDriver,
  type UiDriverOptions,
  type WaitMode,
}
