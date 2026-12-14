import { pcHello, wire } from '@sand/devices-contract'
import { terminalExit, terminalGrid, terminalOutput, terminalsChange } from '@sand/devices-terminal/contract'
import { sig } from '@sand/reactive'
import type { SandThemeMode } from '@sand/ui'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { type Theme, theme } from '@sand/ui-theme/contract'
import { definePlugin } from 'drydock'
import { terminalColors } from './colors'
import { drawer, drawerHead } from './drawer'
import { onPageShown } from './integrations/page'
import type { CreateScreen } from './integrations/xterm'
import { createShelf, type Shelf } from './shelf'

const shelfKey = (session: string, device: string) => `${session}\u0000${device}`

const modeOf = (found: Theme | undefined): SandThemeMode => (found?.mode === 'light' ? 'light' : 'dark')

export default definePlugin({
  name: 'terminal',
  description: "A live terminal drawer along the bottom of a chat, in the thread's folder on the thread's PC",
  inject: { kit, shell, wire },
  apply(ctx) {
    const themeMode = sig<SandThemeMode>(modeOf(ctx.get(theme)))
    const colorsOf = (found: Theme | undefined) => terminalColors(modeOf(found))
    const shelves = new Map<string, Shelf>()
    const folders = new Map<string, string>()
    const tabs = () => [...shelves.values()].flatMap(shelf => shelf.tabs())
    const tabOf = (id: string) => tabs().find(tab => tab.id() === id)
    let loading: Promise<CreateScreen> | undefined

    const styledScreens = () => {
      const xterm = import('./integrations/xterm')
      ctx.kit.style(ctx, xterm.then(module => module.xtermCss))
      return xterm.then(module => module.createScreen)
    }
    const screens = () => (loading ??= styledScreens())

    const shelfOf = ({ session, device, cwd }: Subject & { cwd: string }) => {
      const key = shelfKey(session, device)
      folders.set(key, cwd)
      const found = shelves.get(key)
      if (found) return found
      const made = createShelf({ place: { session, device, cwd: () => folders.get(key) ?? cwd }, wire: ctx.wire, colors: () => colorsOf(ctx.get(theme)), screens })
      shelves.set(key, made)
      return made
    }

    ctx.effect(() => () => {
      for (const shelf of shelves.values()) shelf.dispose()
      shelves.clear()
    })
    ctx.effect(() => ctx.wire.on(terminalOutput, frame => tabOf(frame.id)?.frame(frame), { from: 'all' }))
    ctx.effect(() => ctx.wire.on(terminalGrid, ({ id, ...size }) => tabOf(id)?.grid(size), { from: 'all' }))
    ctx.effect(() => ctx.wire.on(terminalExit, ({ id, code, end }) => tabOf(id)?.exited({ code, end }), { from: 'all' }))
    ctx.effect(() => ctx.wire.on(terminalsChange, ({ session }, pc) => shelves.get(shelfKey(session, pc))?.refresh(), { from: 'all' }))
    ctx.on(pcHello, pc => {
      for (const shelf of shelves.values()) if (shelf.place.device === pc) shelf.refresh()
      for (const tab of tabs()) if (tab.device === pc) tab.reconnect()
    })
    ctx.effect(() => onPageShown(shown => tabs().forEach(tab => tab.visible(shown))))
    ctx.watch(theme, found => {
      themeMode.set(modeOf(found))
      tabs().forEach(tab => tab.paint(colorsOf(found)))
    })
    ctx.effect(() =>
      ctx.shell.aside({
        id: 'terminal',
        kind: 'drawer',
        label: 'Terminal',
        icon: 'term',
        order: 30,
        shows: route => Boolean(ctx.shell.subjectOf(route)?.cwd),
        head: route => drawerHead({ kit: ctx.kit, shell: ctx.shell, themeMode, shelfOf }, route),
        render: route => drawer({ kit: ctx.kit, shell: ctx.shell, themeMode, shelfOf }, route),
      }),
    )
  },
})
