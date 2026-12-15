import { derive, useSignal } from '@sand/reactive'
import { useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Route, Screen, Shell } from '@sand/ui-shell/contract'
import { SettingsList } from './list'
import type { PageLoads } from './load'
import { SettingsPageView } from './page'
import type { PageStore } from './pages'

export interface ScreenParts {
  store: PageStore
  loads: PageLoads
  shell: Shell
  choose(id: string, item?: string): void
}

let indexScrollTop = 0

const indexScroll = {
  read: () => indexScrollTop,
  save: (top: number) => {
    indexScrollTop = top
  },
}

function SettingsMain({
  kit,
  parts,
  phone,
  id,
  page,
}: {
  kit: Kit
  parts: ScreenParts
  phone: ReturnType<typeof derive<boolean>>
  id: string | undefined
  page: ReturnType<typeof derive<ReturnType<PageStore['shown']>>>
}) {
  const { tokens } = useSandTheme()
  const onPhone = useSignal(phone)

  return (
    <div style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1, backgroundColor: tokens.background }}>
      {onPhone && !id ? (
        <SettingsList
          kit={kit}
          parts={{
            store: parts.store,
            current: () => page.get()?.id,
            choose: parts.choose,
            prefetch: parts.loads.prefetch,
            phone: true,
            scroll: indexScroll,
          }}
        />
      ) : (
        <SettingsPageView store={parts.store} loads={parts.loads} page={page} />
      )}
    </div>
  )
}

export const settingsScreen = (kit: Kit, parts: ScreenParts, route: () => Route): Screen => {
  const { store, loads, shell, choose } = parts
  const { kind, id } = route()
  const phone = derive(() => shell.state() === 'phone')
  const page = derive(() => store.shown(id, phone.get()))
  const parent = derive(() => store.pages.get().find(candidate => candidate.id === page.get()?.parent))
  const current = () => page.get()?.id

  return {
    head: () => kit.barTitle(() => page.get()?.label ?? 'Settings'),
    ready: () => loads.ready(page.get()),
    back: () => {
      const found = parent.get()
      return found && { kind, id: found.id }
    },
    nav: {
      label: 'Settings',
      render: () => <SettingsList kit={kit} parts={{ store, current, choose, prefetch: loads.prefetch, phone: false }} />,
    },
    main: () => <SettingsMain kit={kit} parts={parts} phone={phone} id={id} page={page} />,
  }
}
