import { expect, test } from 'bun:test'
import { collectScope, derive, disposeAll } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import { Slide } from '@sand/ui'
import { useRef } from 'react'
import type { ShellState } from '../src/contract'
import { Scrim, useDrawerSlideRef } from '../src/drawer'
import { createTooltips } from '../src/tooltips'

test('a closed sidebar skips layout and both layers are promoted only during a slide', async () => {
  await using page = testPage()
  const drawer = new Slide(0)
  const model = {
    drawer,
    state: derive<ShellState>(() => 'phone'),
    drawerShown: derive(() => drawer.shown()),
    drawerOpen: derive(() => false),
    setDrawer: () => {},
  }
  function Sidebar() {
    const ref = useRef<HTMLElement>(null)
    useDrawerSlideRef(model, ref)
    return <><Scrim model={model} /><nav ref={ref} /></>
  }
  await page.render(<Sidebar />)
  const nav = page.host.querySelector('nav')!.style
  const scrim = page.host.querySelector('div')!.style
  const layers = () => [nav.visibility, nav.willChange, scrim.willChange]
  expect(layers()).toEqual(['hidden', '', ''])
  drawer.hold(0.4)
  expect(layers()).toEqual(['', 'transform', 'opacity'])
  drawer.place(1)
  expect(layers()).toEqual(['', '', ''])
  drawer.hold(0.2)
  drawer.place(0)
  expect(layers()).toEqual(['hidden', '', ''])
})

test('touch-only pages avoid title observation until hover becomes available', async () => {
  await using page = testPage()
  const hover = Object.assign(new EventTarget(), { matches: false })
  const targets = new Set<Node>()
  class Observer {
    observe(node: Node) { targets.add(node) }
    disconnect() { targets.clear() }
  }
  page.install({ matchMedia: () => hover, MutationObserver: Observer })
  const { scope } = collectScope(createTooltips)
  expect(targets.size).toBe(0)
  hover.matches = true
  hover.dispatchEvent(new Event('change'))
  expect(targets.has(document.body)).toBe(true)
  hover.matches = false
  hover.dispatchEvent(new Event('change'))
  expect(targets.size).toBe(0)
  disposeAll(scope)
})
