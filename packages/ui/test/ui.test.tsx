import { afterEach, beforeEach, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import { Check } from 'lucide'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { sandLightPalette as legacyLight } from '../../../plugins/ui/look/theme/src/palette-light'
import { sandPalette as legacyDark } from '../../../plugins/ui/look/theme/src/palette'
import {
  alongWay,
  Banner,
  Button,
  CheckRow,
  closeTopLayer,
  ContextMenu,
  direction,
  dismissible,
  DomBridge,
  EmptyState,
  FaceMark,
  fromSystemEdge,
  hasOpenLayer,
  Icon,
  IconButton,
  Input,
  ListRow,
  MOTION_EASE,
  MOTION_MS,
  mountReact,
  Popover,
  reportScrollIntent,
  Row,
  sandConfig,
  sandDarkPalette,
  sandDarkTheme,
  sandLightPalette,
  sandLightTheme,
  SandThemeProvider,
  sandTokens,
  Section,
  SettingsRow,
  Sheet,
  StatusMark,
  Switch,
  Tabs,
  TextArea,
  Toast,
  Tooltip,
  watchScrollWay,
  WorkRow,
} from '../src'

let container: HTMLElement
let root: Root
let restoreGlobals: (() => void) | undefined

beforeEach(() => {
  const dom = parseHTML('<!doctype html><html><head></head><body><div id="app"></div></body></html>')
  const prev: Record<string, unknown> = {}
  const keys = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'CustomEvent', 'IS_REACT_ACT_ENVIRONMENT']
  for (const key of keys) prev[key] = (globalThis as Record<string, unknown>)[key]
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    CustomEvent: dom.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  container = dom.document.getElementById('app')!
  root = createRoot(container)
  restoreGlobals = () => {
    for (const key of keys) {
      if (prev[key] === undefined) Reflect.deleteProperty(globalThis, key)
      else Object.assign(globalThis, { [key]: prev[key] })
    }
  }
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  restoreGlobals?.()
})

test('canonical Tamagui palettes match legacy sand dark and light palettes 1-to-1', () => {
  expect<unknown>(sandDarkPalette).toEqual(legacyDark)
  expect<unknown>(sandLightPalette).toEqual(legacyLight)
  expect(sandDarkTheme.background).toBe('#1a1a1a')
  expect(sandDarkTheme.color).toBe('#f2f2f2')
  expect(sandLightTheme.background).toBe('#f7f7f7')
  expect(sandLightTheme.color).toBe('#141414')
  expect(sandTokens.radius[1].val).toBe(4)
  expect(sandTokens.radius[2].val).toBe(6)
  expect(sandTokens.radius[3].val).toBe(8)
  expect(MOTION_MS).toBe(150)
  expect(MOTION_EASE).toBe('cubic-bezier(0.22, 1, 0.36, 1)')
  expect(sandConfig.themes.dark).toBeDefined()
  expect(sandConfig.themes.light).toBeDefined()
})

test('core monochrome kit components render and handle interactions', async () => {
  let clicked = 0
  let toggled = false
  let checked = false
  let tab = 'a'
  let sheetOpen = true
  let detent = 'half' as 'half' | 'full'

  function Harness() {
    const [popOpen, setPopOpen] = useState(true)
    const [menuOpen, setMenuOpen] = useState(true)
    return (
      <SandThemeProvider mode="dark">
        <Row>
          <Button variant="primary" onClick={() => clicked++}>
            Save
          </Button>
          <IconButton icon={<Icon node={Check} size={14} />} label="Confirm" onClick={() => clicked++} />
        </Row>
        <Section title="Workspace" meta="2 items">
          <ListRow title="Alpha" subtitle="Ready" active onClick={() => clicked++} />
          <WorkRow title="Thread 1" meta="2m" mark={<FaceMark id="bot-1" tint="sky" state="running" />} trailing={<StatusMark status="running" />} />
          <SettingsRow label="Auto-save" description="Save drafts" control={<Switch checked={toggled} onCheckedChange={value => (toggled = value)} label="Auto-save" />} />
          <CheckRow label="Enable" checked={checked} onChange={value => (checked = value)} />
        </Section>
        <Input placeholder="Search" defaultValue="sand" />
        <TextArea placeholder="Notes" defaultValue="hello" />
        <Tabs
          items={[
            { value: 'a', label: 'Tab A' },
            { value: 'b', label: 'Tab B' },
          ]}
          value={tab}
          onValueChange={next => (tab = next)}
        />
        <Banner tone="warning" title="Heads up">
          Check settings
        </Banner>
        <Toast tone="success" title="Saved" />
        <EmptyState title="Nothing here" description="Create an item to start" />
        <Tooltip content="More info">
          <span>Hover me</span>
        </Tooltip>
        <Popover open={popOpen} onOpenChange={setPopOpen} trigger={<button type="button">Open</button>}>
          <span>Popover body</span>
        </Popover>
        <ContextMenu
          open={menuOpen}
          onOpenChange={setMenuOpen}
          items={[
            { id: 'copy', label: 'Copy', onSelect: () => clicked++ },
            { id: 'sep', label: '', separator: true },
            { id: 'del', label: 'Delete', danger: true },
          ]}
        />
        <Sheet open={sheetOpen} onOpenChange={next => (sheetOpen = next)} title="Details" detent={detent} onDetentChange={next => (detent = next)}>
          <div>Sheet body</div>
        </Sheet>
      </SandThemeProvider>
    )
  }

  await act(async () => {
    root.render(<Harness />)
  })

  expect(container.querySelector('[data-sand-theme="dark"]')).not.toBeNull()
  expect(container.textContent).toContain('Save')
  expect(container.textContent).toContain('Workspace')
  expect(container.textContent).toContain('Running')
  expect(container.textContent).toContain('Popover body')
  expect(container.textContent).toContain('Sheet body')

  const saveBtn = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent === 'Save')!
  await act(async () => {
    saveBtn.click()
  })
  expect(clicked).toBe(1)

  const sw = container.querySelector('[role="switch"]') as HTMLButtonElement
  await act(async () => {
    sw.click()
  })
  expect(toggled).toBe(true)

  const expandBtn = container.querySelector('[aria-label="Expand sheet"]') as HTMLButtonElement
  await act(async () => {
    expandBtn.click()
  })
  expect<string>(detent).toBe('full')
})

test('DomBridge mounts imperative DOM inside React and runs cleanup on unmount', async () => {
  let mounted = 0
  let disposed = 0

  const mount = (el: HTMLDivElement) => {
    mounted++
    const child = document.createElement('span')
    child.textContent = 'imperative-node'
    el.appendChild(child)
    return () => {
      disposed++
    }
  }

  await act(async () => {
    root.render(<DomBridge mount={mount} data-testid="bridge" />)
  })

  expect(mounted).toBe(1)
  expect(disposed).toBe(0)
  expect(container.querySelector('[data-testid="bridge"]')?.textContent).toBe('imperative-node')

  await act(async () => {
    root.render(null)
  })

  expect(disposed).toBe(1)
})

test('mountReact mounts and cleanly unmounts a React subtree inside a legacy DOM container', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)

  let dispose: (() => void) | undefined
  await act(async () => {
    dispose = mountReact(
      <Button variant="primary">Mounted</Button>,
      host,
      { theme: 'light' },
    )
  })

  expect(host.querySelector('[data-sand-theme="light"]')).not.toBeNull()
  expect(host.textContent).toContain('Mounted')

  await act(async () => {
    dispose?.()
  })

  expect(host.textContent).toBe('')
  host.remove()
})

test('gesture, scroll-intent, and layer-stack utilities behave correctly', () => {
  expect(direction(2, 2)).toBe('undecided')
  expect(direction(24, 4)).toBe('right')
  expect(direction(-24, 4)).toBe('left')
  expect(direction(2, -24)).toBe('up')
  expect(alongWay('left', -12, 40)).toBe(-12)
  expect(fromSystemEdge(10, 400)).toBe(true)
  expect(fromSystemEdge(200, 400)).toBe(false)

  const seenWays: string[] = []
  const target = document.createElement('div')
  const stopScroll = watchScrollWay(target, way => seenWays.push(way))
  reportScrollIntent(target, 'up')
  stopScroll()
  expect(seenWays).toEqual([])

  let closed = 0
  const stopLayer = dismissible(() => closed++)
  expect(hasOpenLayer()).toBe(true)
  expect(closeTopLayer()).toBe(true)
  expect(closed).toBe(1)
  stopLayer()
  expect(hasOpenLayer()).toBe(false)
})
