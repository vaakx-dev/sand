import type {
  IosButton,
  IosControlAction,
  IosKey,
  IosScreenSize,
  IosUiActionResult,
  IosUiBounds,
  IosUiDriverKind,
  IosUiNode,
  IosUiSnapshot,
} from '../contract'
import type { IosCommandExec, IosUiDriverInfo } from './app'

type IosUiActionKind = 'tap' | 'fill' | 'swipe' | 'scroll_until' | 'button' | 'wait' | 'screenshot'
type IosSwipeDirection = 'up' | 'down' | 'left' | 'right'
type IosWaitMode = 'stable' | 'present' | 'absent'

interface IosUiActionInput {
  udid: string
  action: IosUiActionKind
  ref?: string
  x?: number
  y?: number
  x2?: number
  y2?: number
  text?: string
  direction?: IosSwipeDirection
  match?: string
  maxScrolls?: number
  button?: IosButton
  mode?: IosWaitMode
  timeoutMs?: number
  durationMs?: number
  annotate?: boolean
}

interface IosControlResult {
  ok: boolean
  warning?: string
  imageBase64?: string
  mimeType?: string
}

interface IosUiDriverOptions {
  exec: IosCommandExec
  onMutation?: (udid: string) => void
  settleMs?: number
  pollMs?: number
}

interface IosUiDriver {
  snapshot(udid: string): Promise<IosUiSnapshot>
  act(input: IosUiActionInput): Promise<IosUiActionResult>
  control(udid: string, action: IosControlAction): Promise<IosControlResult>
}

interface Point {
  x: number
  y: number
}

const DEFAULT_SCREEN: IosScreenSize = { width: 390, height: 844 }
const DEFAULT_SETTLE_MS = 300
const DEFAULT_POLL_MS = 250
const DEFAULT_WAIT_TIMEOUT_MS = 5000
const DEFAULT_SWIPE_MS = 300
const DEFAULT_MAX_SCROLLS = 10
const SPARSE_NODE_THRESHOLD = 3
const DRAG_MIN_DISTANCE = 10

const INSTALL_DRIVER_HINT =
  'Install idb (brew tap facebook/fb && brew install idb-companion) or AXe (brew tap cameroncooke/axe && brew install axe) for accessibility inspection and UI interaction.'

const AX_FRAME_EXPR = /\{\{\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\}\s*,\s*\{\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\}\}/

const INTERACTIVE_ROLES = new Set([
  'button',
  'textfield',
  'securetextfield',
  'searchfield',
  'textarea',
  'switch',
  'checkbox',
  'radiobutton',
  'slider',
  'stepper',
  'cell',
  'link',
  'tab',
  'tabbar',
  'segmentedcontrol',
  'popupbutton',
  'menuitem',
  'pickerwheel',
  'toggle',
])

const IDB_BUTTON_MAP: Partial<Record<IosButton, string>> = {
  home: 'HOME',
  lock: 'LOCK',
  siri: 'SIRI',
}

const AXE_BUTTON_MAP: Partial<Record<IosButton, string>> = {
  home: 'home',
  lock: 'lock',
  siri: 'siri',
}

const HID_KEY_CODES: Record<IosKey, number> = {
  enter: 40,
  delete: 42,
  tab: 43,
  escape: 41,
  up: 82,
  down: 81,
  left: 80,
  right: 79,
}

function readString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function readBoolean(record: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'boolean') return value
  }
  return undefined
}

function parseBounds(record: Record<string, unknown>): IosUiBounds | undefined {
  const frameObj = record.frame ?? record.bounds
  if (frameObj && typeof frameObj === 'object' && !Array.isArray(frameObj)) {
    const f = frameObj as Record<string, unknown>
    if (
      typeof f.x === 'number' &&
      typeof f.y === 'number' &&
      typeof f.width === 'number' &&
      typeof f.height === 'number'
    ) {
      return {
        x: Math.round(f.x),
        y: Math.round(f.y),
        width: Math.round(f.width),
        height: Math.round(f.height),
      }
    }
  }

  const axFrame = record.AXFrame ?? record.frame
  if (typeof axFrame === 'string') {
    const match = AX_FRAME_EXPR.exec(axFrame)
    if (match?.[1] && match[2] && match[3] && match[4]) {
      return {
        x: Math.round(Number(match[1])),
        y: Math.round(Number(match[2])),
        width: Math.round(Number(match[3])),
        height: Math.round(Number(match[4])),
      }
    }
  }

  return undefined
}

function normalizeRole(raw?: string): string {
  if (!raw) return 'element'
  const cleaned = raw.replace(/^AX/i, '').replace(/^XCUIElementType/i, '').trim()
  return cleaned ? cleaned.toLowerCase() : 'element'
}

function isVisibleBounds(bounds: IosUiBounds, screen: IosScreenSize): boolean {
  if (bounds.width <= 0 || bounds.height <= 0) return false
  if (bounds.x + bounds.width <= 0 || bounds.y + bounds.height <= 0) return false
  if (bounds.x >= screen.width || bounds.y >= screen.height) return false
  return true
}

function collectRawNodes(root: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(root)) {
    for (const item of root) collectRawNodes(item, out)
    return
  }
  if (!root || typeof root !== 'object') return
  const record = root as Record<string, unknown>
  out.push(record)
  const children = record.children ?? record.AXChildren ?? record.elements
  if (Array.isArray(children)) {
    for (const child of children) collectRawNodes(child, out)
  }
}

function inferScreenFromTree(records: Record<string, unknown>[], fallback: IosScreenSize): IosScreenSize {
  let maxW = 0
  let maxH = 0
  for (const rec of records) {
    const role = normalizeRole(readString(rec, ['type', 'role', 'AXRole', 'role_description']))
    if (role !== 'application' && role !== 'window' && role !== 'group') continue
    const bounds = parseBounds(rec)
    if (bounds && bounds.width > maxW && bounds.height > maxH) {
      maxW = bounds.width
      maxH = bounds.height
    }
  }
  return maxW > 0 && maxH > 0 ? { width: maxW, height: maxH } : fallback
}

function parseIosAccessibilityTree(
  jsonText: string,
  udid: string,
  screen: IosScreenSize,
  driver: IosUiDriverKind,
): IosUiSnapshot {
  const capturedAt = Date.now()
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return {
      udid,
      width: screen.width,
      height: screen.height,
      driver,
      nodes: [],
      sparse: true,
      hint: 'Accessibility tree output could not be parsed. Use screenshot to inspect the screen.',
      capturedAt,
    }
  }

  const records: Record<string, unknown>[] = []
  collectRawNodes(parsed, records)
  const resolvedScreen = inferScreenFromTree(records, screen)
  const nodes: IosUiNode[] = []
  let refCounter = 0

  for (const rec of records) {
    const bounds = parseBounds(rec)
    if (!bounds || !isVisibleBounds(bounds, resolvedScreen)) continue

    const role = normalizeRole(readString(rec, ['type', 'role', 'AXRole', 'role_description']))
    const label = readString(rec, ['AXLabel', 'label'])
    const title = readString(rec, ['title', 'AXTitle'])
    const value = readString(rec, ['AXValue', 'value'])
    const identifier = readString(rec, ['AXUniqueId', 'identifier', 'id'])
    const enabled = readBoolean(rec, ['enabled', 'AXEnabled'])
    const focused = readBoolean(rec, ['focused', 'AXFocused'])

    const interactive = INTERACTIVE_ROLES.has(role)
    const hasSemantics = Boolean(label || title || value || identifier)
    if (!interactive && !hasSemantics) continue
    if (role === 'application' || role === 'window') continue

    refCounter += 1
    nodes.push({
      ref: `@e${refCounter}`,
      role,
      ...(label ? { label } : {}),
      ...(title ? { title } : {}),
      ...(value ? { value } : {}),
      ...(identifier ? { identifier } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      ...(focused !== undefined ? { focused } : {}),
      bounds,
    })
  }

  const sparse = nodes.length < SPARSE_NODE_THRESHOLD
  return {
    udid,
    width: resolvedScreen.width,
    height: resolvedScreen.height,
    driver,
    nodes,
    sparse,
    ...(sparse
      ? { hint: 'Few semantic accessibility nodes found. Use screenshot with coordinates if needed.' }
      : {}),
    capturedAt,
  }
}

function centerOf(bounds: IosUiBounds): Point {
  return {
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2),
  }
}

function findMatchingNode(nodes: IosUiNode[], query: string): IosUiNode | undefined {
  const needle = query.trim().toLowerCase()
  if (!needle) return undefined
  return nodes.find(node => {
    if (node.ref.toLowerCase() === needle) return true
    if (node.label?.toLowerCase().includes(needle)) return true
    if (node.title?.toLowerCase().includes(needle)) return true
    if (node.value?.toLowerCase().includes(needle)) return true
    if (node.identifier?.toLowerCase().includes(needle)) return true
    return false
  })
}

function snapshotSignature(snap: IosUiSnapshot): string {
  return snap.nodes
    .map(n => `${n.role}:${n.label ?? ''}:${n.title ?? ''}:${n.value ?? ''}:${n.bounds.x},${n.bounds.y}`)
    .join('|')
}

function swipeEndpoints(direction: IosSwipeDirection, screen: IosScreenSize): { x1: number; y1: number; x2: number; y2: number } {
  const cx = Math.round(screen.width / 2)
  const cy = Math.round(screen.height / 2)
  switch (direction) {
    case 'up':
      return { x1: cx, y1: Math.round(screen.height * 0.78), x2: cx, y2: Math.round(screen.height * 0.22) }
    case 'down':
      return { x1: cx, y1: Math.round(screen.height * 0.22), x2: cx, y2: Math.round(screen.height * 0.78) }
    case 'left':
      return { x1: Math.round(screen.width * 0.8), y1: cy, x2: Math.round(screen.width * 0.2), y2: cy }
    case 'right':
      return { x1: Math.round(screen.width * 0.2), y1: cy, x2: Math.round(screen.width * 0.8), y2: cy }
  }
}

function parseImageDimensions(bytes: Uint8Array): { width: number; height: number; mimeType: string } | undefined {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return { width: view.getUint32(16, false), height: view.getUint32(20, false), mimeType: 'image/png' }
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break
      const marker = bytes[offset + 1]
      if (marker === undefined) break
      const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)
      if (marker === 0xc0 || marker === 0xc2) {
        const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0)
        const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0)
        return { width, height, mimeType: 'image/jpeg' }
      }
      if (length < 2) break
      offset += 2 + length
    }
    return { width: DEFAULT_SCREEN.width, height: DEFAULT_SCREEN.height, mimeType: 'image/jpeg' }
  }
  return undefined
}

function hasInteractiveDriver(driver: IosUiDriverInfo): driver is { kind: 'idb' | 'axe'; binary: string } {
  return (driver.kind === 'idb' || driver.kind === 'axe') && Boolean(driver.binary)
}

function scalePoint(x: number, y: number, viewWidth: number, viewHeight: number, screen: IosScreenSize): Point {
  return {
    x: Math.round((x / viewWidth) * screen.width),
    y: Math.round((y / viewHeight) * screen.height),
  }
}

function createIosUiDriver({
  exec,
  onMutation,
  settleMs = DEFAULT_SETTLE_MS,
  pollMs = DEFAULT_POLL_MS,
}: IosUiDriverOptions): IosUiDriver {
  const refMaps = new Map<string, Map<string, IosUiNode>>()
  const screenCache = new Map<string, IosScreenSize>()
  const activeTouch = new Map<string, Point>()

  function cachedScreen(udid: string): IosScreenSize {
    return screenCache.get(udid) ?? DEFAULT_SCREEN
  }

  function storeSnapshot(snap: IosUiSnapshot): void {
    screenCache.set(snap.udid, { width: snap.width, height: snap.height })
    const refs = new Map<string, IosUiNode>()
    for (const node of snap.nodes) refs.set(node.ref, node)
    refMaps.set(snap.udid, refs)
  }

  async function settle(udid: string): Promise<void> {
    onMutation?.(udid)
    if (settleMs > 0) await Bun.sleep(settleMs)
  }

  async function snapshot(udid: string): Promise<IosUiSnapshot> {
    const driver = await exec.uiDriver()
    const screen = cachedScreen(udid)

    if (!hasInteractiveDriver(driver)) {
      const fallback: IosUiSnapshot = {
        udid,
        width: screen.width,
        height: screen.height,
        driver: 'simctl',
        nodes: [],
        sparse: true,
        hint: INSTALL_DRIVER_HINT,
        capturedAt: Date.now(),
      }
      storeSnapshot(fallback)
      return fallback
    }

    const argv =
      driver.kind === 'idb'
        ? [driver.binary, 'ui', 'describe-all', '--udid', udid]
        : [driver.binary, 'describe-ui', '--udid', udid]
    const result = await exec.run(argv)
    if (result.code !== 0) {
      const failedSnap: IosUiSnapshot = {
        udid,
        width: screen.width,
        height: screen.height,
        driver: driver.kind,
        nodes: [],
        sparse: true,
        hint: result.stderr.trim() || result.stdout.trim() || `${driver.kind} describe failed`,
        capturedAt: Date.now(),
      }
      storeSnapshot(failedSnap)
      return failedSnap
    }

    const parsed = parseIosAccessibilityTree(result.stdout, udid, screen, driver.kind)
    storeSnapshot(parsed)
    return parsed
  }

  async function resolvePoint(udid: string, ref?: string, x?: number, y?: number): Promise<{ point?: Point; error?: string }> {
    if (ref) {
      let node = refMaps.get(udid)?.get(ref)
      if (!node) {
        await snapshot(udid)
        node = refMaps.get(udid)?.get(ref)
      }
      if (!node) return { error: `Unknown ref "${ref}". Take a fresh snapshot first.` }
      return { point: centerOf(node.bounds) }
    }
    if (x !== undefined && y !== undefined) {
      return { point: { x: Math.round(x), y: Math.round(y) } }
    }
    return { error: 'Either ref or (x, y) coordinates are required' }
  }

  async function runTap(udid: string, point: Point, driver: { kind: 'idb' | 'axe'; binary: string }): Promise<{ ok: boolean; detail?: string }> {
    const argv =
      driver.kind === 'idb'
        ? [driver.binary, 'ui', 'tap', String(point.x), String(point.y), '--udid', udid]
        : [driver.binary, 'tap', '-x', String(point.x), '-y', String(point.y), '--udid', udid]
    const result = await exec.run(argv)
    return result.code === 0 ? { ok: true } : { ok: false, detail: result.stderr.trim() || result.stdout.trim() }
  }

  async function runType(udid: string, text: string, driver: { kind: 'idb' | 'axe'; binary: string }): Promise<{ ok: boolean; detail?: string }> {
    const argv =
      driver.kind === 'idb'
        ? [driver.binary, 'ui', 'text', text, '--udid', udid]
        : [driver.binary, 'type', text, '--udid', udid]
    const result = await exec.run(argv)
    return result.code === 0 ? { ok: true } : { ok: false, detail: result.stderr.trim() || result.stdout.trim() }
  }

  async function runSwipe(
    udid: string,
    coords: { x1: number; y1: number; x2: number; y2: number },
    durationMs: number,
    driver: { kind: 'idb' | 'axe'; binary: string },
  ): Promise<{ ok: boolean; detail?: string }> {
    const durationSec = (durationMs / 1000).toFixed(2)
    const argv =
      driver.kind === 'idb'
        ? [
            driver.binary,
            'ui',
            'swipe',
            String(coords.x1),
            String(coords.y1),
            String(coords.x2),
            String(coords.y2),
            '--duration',
            durationSec,
            '--udid',
            udid,
          ]
        : [
            driver.binary,
            'swipe',
            '--start-x',
            String(coords.x1),
            '--start-y',
            String(coords.y1),
            '--end-x',
            String(coords.x2),
            '--end-y',
            String(coords.y2),
            '--duration',
            durationSec,
            '--udid',
            udid,
          ]
    const result = await exec.run(argv)
    return result.code === 0 ? { ok: true } : { ok: false, detail: result.stderr.trim() || result.stdout.trim() }
  }

  async function runKey(udid: string, key: IosKey, driver: { kind: 'idb' | 'axe'; binary: string }): Promise<{ ok: boolean; detail?: string }> {
    const code = String(HID_KEY_CODES[key])
    const argv =
      driver.kind === 'idb'
        ? [driver.binary, 'ui', 'key', code, '--udid', udid]
        : [driver.binary, 'key', code, '--udid', udid]
    const result = await exec.run(argv)
    return result.code === 0 ? { ok: true } : { ok: false, detail: result.stderr.trim() || result.stdout.trim() }
  }

  async function runButton(
    udid: string,
    button: IosButton,
    driver: IosUiDriverInfo,
  ): Promise<{ ok: boolean; detail?: string }> {
    if (!hasInteractiveDriver(driver)) {
      return { ok: false, detail: `Button "${button}" requires idb or axe. ${INSTALL_DRIVER_HINT}` }
    }
    const mapped = driver.kind === 'idb' ? IDB_BUTTON_MAP[button] : AXE_BUTTON_MAP[button]
    if (!mapped) {
      return {
        ok: false,
        detail: `Button "${button}" is not directly supported by ${driver.kind}. Use Simulator.app or a supported button (home, lock, siri, screenshot).`,
      }
    }
    const argv =
      driver.kind === 'idb'
        ? [driver.binary, 'ui', 'button', mapped, '--udid', udid]
        : [driver.binary, 'button', mapped, '--udid', udid]
    const result = await exec.run(argv)
    return result.code === 0 ? { ok: true } : { ok: false, detail: result.stderr.trim() || result.stdout.trim() }
  }

  async function tap(input: IosUiActionInput): Promise<IosUiActionResult> {
    const driver = await exec.uiDriver()
    if (!hasInteractiveDriver(driver)) return { ok: false, detail: `Tap requires idb or axe. ${INSTALL_DRIVER_HINT}` }
    const resolved = await resolvePoint(input.udid, input.ref, input.x, input.y)
    if (!resolved.point) return { ok: false, detail: resolved.error }
    const res = await runTap(input.udid, resolved.point, driver)
    if (!res.ok) return res
    await settle(input.udid)
    return { ok: true, snapshot: await snapshot(input.udid) }
  }

  async function fill(input: IosUiActionInput): Promise<IosUiActionResult> {
    if (input.text === undefined) return { ok: false, detail: 'text is required for fill' }
    const driver = await exec.uiDriver()
    if (!hasInteractiveDriver(driver)) return { ok: false, detail: `Fill requires idb or axe. ${INSTALL_DRIVER_HINT}` }
    if (input.ref || (input.x !== undefined && input.y !== undefined)) {
      const resolved = await resolvePoint(input.udid, input.ref, input.x, input.y)
      if (!resolved.point) return { ok: false, detail: resolved.error }
      const tapRes = await runTap(input.udid, resolved.point, driver)
      if (!tapRes.ok) return tapRes
    }
    const typeRes = await runType(input.udid, input.text, driver)
    if (!typeRes.ok) return typeRes
    await settle(input.udid)
    return { ok: true, snapshot: await snapshot(input.udid) }
  }

  async function swipe(input: IosUiActionInput): Promise<IosUiActionResult> {
    const driver = await exec.uiDriver()
    if (!hasInteractiveDriver(driver)) return { ok: false, detail: `Swipe requires idb or axe. ${INSTALL_DRIVER_HINT}` }
    const screen = cachedScreen(input.udid)
    let coords: { x1: number; y1: number; x2: number; y2: number }
    if (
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
    } else if (input.direction) {
      coords = swipeEndpoints(input.direction, screen)
    } else {
      return { ok: false, detail: 'Either direction or (x, y, x2, y2) is required for swipe' }
    }
    const res = await runSwipe(input.udid, coords, input.durationMs ?? DEFAULT_SWIPE_MS, driver)
    if (!res.ok) return res
    await settle(input.udid)
    return { ok: true, snapshot: await snapshot(input.udid) }
  }

  async function scrollUntil(input: IosUiActionInput): Promise<IosUiActionResult> {
    if (!input.match) return { ok: false, detail: 'match is required for scroll_until' }
    const driver = await exec.uiDriver()
    if (!hasInteractiveDriver(driver)) {
      return { ok: false, detail: `scroll_until requires idb or axe. ${INSTALL_DRIVER_HINT}` }
    }
    const direction = input.direction ?? 'up'
    const maxScrolls = input.maxScrolls ?? DEFAULT_MAX_SCROLLS
    let prevSig: string | undefined

    for (let attempt = 0; attempt < maxScrolls; attempt += 1) {
      const snap = await snapshot(input.udid)
      const matched = findMatchingNode(snap.nodes, input.match)
      if (matched) return { ok: true, snapshot: snap, matched }
      const sig = snapshotSignature(snap)
      if (prevSig !== undefined && sig === prevSig) {
        return { ok: false, detail: `Reached end of scroll without finding "${input.match}"`, snapshot: snap }
      }
      prevSig = sig
      const coords = swipeEndpoints(direction, { width: snap.width, height: snap.height })
      const res = await runSwipe(input.udid, coords, input.durationMs ?? DEFAULT_SWIPE_MS, driver)
      if (!res.ok) return { ok: false, detail: res.detail, snapshot: snap }
      await settle(input.udid)
    }

    const finalSnap = await snapshot(input.udid)
    const matched = findMatchingNode(finalSnap.nodes, input.match)
    if (matched) return { ok: true, snapshot: finalSnap, matched }
    return {
      ok: false,
      detail: `Did not find "${input.match}" within ${maxScrolls} scrolls`,
      snapshot: finalSnap,
    }
  }

  async function pressButton(input: IosUiActionInput): Promise<IosUiActionResult> {
    if (!input.button) return { ok: false, detail: 'button is required for button action' }
    if (input.button === 'screenshot') return screenshot(input)
    const driver = await exec.uiDriver()
    const res = await runButton(input.udid, input.button, driver)
    if (!res.ok) return res
    await settle(input.udid)
    return { ok: true, snapshot: await snapshot(input.udid) }
  }

  async function waitForUi(input: IosUiActionInput): Promise<IosUiActionResult> {
    const mode = input.mode ?? 'stable'
    if ((mode === 'present' || mode === 'absent') && !input.match) {
      return { ok: false, detail: `match is required for wait mode "${mode}"` }
    }
    const deadline = Date.now() + (input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
    let prevSig: string | undefined
    let lastSnap: IosUiSnapshot | undefined

    while (true) {
      const snap = await snapshot(input.udid)
      lastSnap = snap
      if (mode === 'present' && input.match) {
        const matched = findMatchingNode(snap.nodes, input.match)
        if (matched) return { ok: true, snapshot: snap, matched }
      } else if (mode === 'absent' && input.match) {
        const matched = findMatchingNode(snap.nodes, input.match)
        if (!matched) return { ok: true, snapshot: snap }
      } else if (mode === 'stable') {
        const sig = snapshotSignature(snap)
        if (prevSig !== undefined && sig === prevSig) {
          return { ok: true, snapshot: snap }
        }
        prevSig = sig
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        return { ok: false, detail: `Timed out waiting for UI to be ${mode}`, snapshot: lastSnap }
      }
      await Bun.sleep(Math.min(pollMs, remaining))
    }
  }

  async function screenshot(input: IosUiActionInput): Promise<IosUiActionResult> {
    const bytes = await exec.screenshot(input.udid, 'png')
    const dims = parseImageDimensions(bytes)
    const screen = cachedScreen(input.udid)
    const width = dims?.width ?? screen.width
    const height = dims?.height ?? screen.height
    const mimeType = dims?.mimeType ?? 'image/png'
    const imageBase64 = Buffer.from(bytes).toString('base64')
    const snap = input.annotate ? await snapshot(input.udid) : undefined
    return {
      ok: true,
      imageBase64,
      mimeType,
      width,
      height,
      ...(snap ? { snapshot: snap } : {}),
    }
  }

  async function act(input: IosUiActionInput): Promise<IosUiActionResult> {
    switch (input.action) {
      case 'tap':
        return tap(input)
      case 'fill':
        return fill(input)
      case 'swipe':
        return swipe(input)
      case 'scroll_until':
        return scrollUntil(input)
      case 'button':
        return pressButton(input)
      case 'wait':
        return waitForUi(input)
      case 'screenshot':
        return screenshot(input)
    }
  }

  async function control(udid: string, action: IosControlAction): Promise<IosControlResult> {
    if (action.type === 'button' && action.button === 'screenshot') {
      const shot = await screenshot({ udid, action: 'screenshot' })
      return { ok: shot.ok, imageBase64: shot.imageBase64, mimeType: shot.mimeType }
    }

    const driver = await exec.uiDriver()
    if (!hasInteractiveDriver(driver)) {
      return { ok: false, warning: `Interactive control requires idb or axe. ${INSTALL_DRIVER_HINT}` }
    }

    const screen = cachedScreen(udid)
    switch (action.type) {
      case 'tap': {
        const pt = scalePoint(action.x, action.y, action.width, action.height, screen)
        const res = await runTap(udid, pt, driver)
        if (res.ok) onMutation?.(udid)
        return res.ok ? { ok: true } : { ok: false, warning: res.detail }
      }
      case 'touch': {
        const pt = scalePoint(action.x, action.y, action.width, action.height, screen)
        if (action.action === 'down') {
          activeTouch.set(udid, pt)
          return { ok: true }
        }
        if (action.action === 'move') return { ok: true }
        const start = activeTouch.get(udid)
        activeTouch.delete(udid)
        if (!start) return { ok: true }
        const dist = Math.hypot(pt.x - start.x, pt.y - start.y)
        const res =
          dist >= DRAG_MIN_DISTANCE
            ? await runSwipe(udid, { x1: start.x, y1: start.y, x2: pt.x, y2: pt.y }, DEFAULT_SWIPE_MS, driver)
            : await runTap(udid, pt, driver)
        if (res.ok) onMutation?.(udid)
        return res.ok ? { ok: true } : { ok: false, warning: res.detail }
      }
      case 'swipe': {
        const p1 = scalePoint(action.x1, action.y1, action.width, action.height, screen)
        const p2 = scalePoint(action.x2, action.y2, action.width, action.height, screen)
        const res = await runSwipe(
          udid,
          { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y },
          action.durationMs ?? DEFAULT_SWIPE_MS,
          driver,
        )
        if (res.ok) onMutation?.(udid)
        return res.ok ? { ok: true } : { ok: false, warning: res.detail }
      }
      case 'scroll': {
        const start = scalePoint(action.x, action.y, action.width, action.height, screen)
        const end = {
          x: Math.max(0, Math.min(screen.width, Math.round(start.x - action.dx))),
          y: Math.max(0, Math.min(screen.height, Math.round(start.y - action.dy))),
        }
        const res = await runSwipe(udid, { x1: start.x, y1: start.y, x2: end.x, y2: end.y }, 200, driver)
        if (res.ok) onMutation?.(udid)
        return res.ok ? { ok: true } : { ok: false, warning: res.detail }
      }
      case 'text': {
        const res = await runType(udid, action.text, driver)
        if (res.ok) onMutation?.(udid)
        return res.ok ? { ok: true } : { ok: false, warning: res.detail }
      }
      case 'key': {
        const res = await runKey(udid, action.key, driver)
        if (res.ok) onMutation?.(udid)
        return res.ok ? { ok: true } : { ok: false, warning: res.detail }
      }
      case 'button': {
        const res = await runButton(udid, action.button, driver)
        if (res.ok) onMutation?.(udid)
        return res.ok ? { ok: true } : { ok: false, warning: res.detail }
      }
    }
  }

  return { snapshot, act, control }
}

export {
  createIosUiDriver,
  parseIosAccessibilityTree,
  type IosControlResult,
  type IosSwipeDirection,
  type IosUiActionInput,
  type IosUiActionKind,
  type IosUiDriver,
  type IosUiDriverOptions,
  type IosWaitMode,
}
