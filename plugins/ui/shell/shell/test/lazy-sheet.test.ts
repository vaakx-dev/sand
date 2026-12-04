import { expect, test } from 'bun:test'
import { pageBuild } from '@sand/devices-contract'
import { lazySheetSlot, shell, type Shell, type SheetSpec } from '@sand/ui-shell/contract'
import { createApp, scopeError } from 'drydock'

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

const unused = (): never => {
  throw new Error('not used by sheets')
}

const shellShowing = (shown: string[]): Shell => ({
  nav: unused,
  section: unused,
  route: unused,
  open: unused,
  land: unused,
  link: unused,
  back: unused,
  current: unused,
  requested: unused,
  state: unused,
  sheet: spec => {
    shown.push(String(spec.title))
    return { close: () => undefined }
  },
  aside: unused,
  showAside: unused,
  asideOpen: unused,
  showChat: unused,
  subject: unused,
  subjectOf: unused,
  row: unused,
  mount: unused,
  swipe: unused,
})

const appWithShell = () => {
  const ctx = createApp()
  const shown: string[] = []
  const reported: unknown[] = []
  ctx.on(scopeError, (_scope, error) => void reported.push(error))
  ctx.provide(pageBuild, { current: async () => true })
  ctx.provide(shell, shellShowing(shown))
  return { ctx, shown, reported }
}

const failingOnce = () => {
  let attempts = 0
  return () => (++attempts === 1 ? Promise.reject(new Error('Failed to fetch module')) : Promise.resolve({ greeting: 'Add a PC' }))
}

const titled = ({ greeting }: { greeting: string }): SheetSpec => ({ label: greeting, title: greeting, body: () => null })

test('a lazy sheet opens once its part loads, opens nothing when loading fails, and loads again on the next open', async () => {
  const { ctx, shown, reported } = appWithShell()
  const slot = lazySheetSlot(ctx, failingOnce())

  slot.open(titled)
  expect(slot.isOpen()).toBe(true)
  await settle()
  expect(shown).toEqual([])
  expect(slot.isOpen()).toBe(false)
  expect(reported).toHaveLength(1)

  slot.open(titled)
  await settle()
  expect(shown).toEqual(['Add a PC'])

  slot.open(titled)
  expect(shown).toEqual(['Add a PC', 'Add a PC'])
})

test('a lazy sheet closed while its part loads stays closed', async () => {
  const { ctx, shown } = appWithShell()
  const slot = lazySheetSlot(ctx, async () => ({ greeting: 'Add a PC' }))

  slot.open(titled)
  slot.close()
  await settle()
  expect(shown).toEqual([])
  expect(slot.isOpen()).toBe(false)
})
