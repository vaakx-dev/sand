import { derive, effect, useComputed, useSignal, whenSettled } from '@sand/reactive'
import { DomBridge, HybridNode, useSandTheme } from '@sand/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { drawerPositionStyle, useDrawerSlideRef } from './drawer'
import type { Model } from './model'
import { Brand, FootRow, GroupList, NavList, QuietNavList } from './rows'
import type { Built, Nav } from './screens'
import { syncBarSurface } from './viewport'

function BackToChatsButton({ model }: { model: Model }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const btn = model.kit.backButton({ title: 'Back to chats', onClick: () => model.leaveNav() })
      container.appendChild(btn)
      return () => btn.remove()
    },
    [model],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function HideSidebarButton({ model }: { model: Model }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const btn = model.kit.closeButton({ title: 'Hide the sidebar', onClick: () => model.setDrawer(false) })
      container.appendChild(btn)
      return () => btn.remove()
    },
    [model],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function ScreenList({ model, nav }: { model: Model; nav: Nav }) {
  const { tokens } = useSandTheme()
  return (
    <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
      <div style={{ marginTop: -8, display: 'flex', height: 48, flexShrink: 0, alignItems: 'center', gap: 4 }}>
        <BackToChatsButton model={model} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14, fontWeight: 600, color: tokens.color }}>
          {nav.label}
        </span>
      </div>
      <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
        <HybridNode value={nav.body} />
      </div>
    </div>
  )
}

function useContextMenuHost(model: Model) {
  const menu = useMemo(() => model.kit.contextMenu(), [model.kit])
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const el = menu.view()
      container.appendChild(el)
      return () => el.remove()
    },
    [menu],
  )
  return { menu, view: <DomBridge mount={mount} style={{ display: 'contents' }} /> }
}

function AppList({ model, hidden }: { model: Model; hidden: boolean }) {
  const { menu, view } = useContextMenuHost(model)
  return (
    <div style={{ display: hidden ? 'none' : 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
      <Brand model={model} phone={false} />
      <NavList model={model} phone={false} />
      <div style={{ position: 'relative', display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
        <div
          style={{
            marginLeft: -8,
            marginRight: -8,
            display: 'flex',
            minHeight: 0,
            flex: 1,
            flexDirection: 'column',
            overflowY: 'auto',
            paddingLeft: 8,
            paddingRight: 8,
            paddingBottom: 8,
          }}
        >
          <GroupList model={model} menu={menu} look={{ phone: false }} />
        </div>
      </div>
      <QuietNavList model={model} phone={false} />
      <FootRow model={model} />
      {view}
    </div>
  )
}

function PhoneList({ model }: { model: Model }) {
  const { menu, view } = useContextMenuHost(model)
  return (
    <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
      <div style={{ display: 'flex', height: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12, paddingRight: 12 }}>
        <Brand model={model} phone={true} />
        <HideSidebarButton model={model} />
      </div>
      <div
        className="overflow-y-auto"
        style={{
          display: 'flex',
          minHeight: 0,
          flex: 1,
          flexDirection: 'column',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          paddingLeft: 12,
          paddingRight: 12,
          paddingBottom: 8,
          scrollbarWidth: 'none',
        }}
      >
        <NavList model={model} phone={true} />
        <GroupList model={model} menu={menu} look={{ phone: true }} />
      </div>
      <div style={{ flexShrink: 0, paddingLeft: 12, paddingRight: 12, paddingBottom: 4 }}>
        <QuietNavList model={model} phone={true} />
      </div>
      <div style={{ flexShrink: 0, paddingLeft: 12, paddingRight: 12, paddingBottom: 8 }}>
        <FootRow model={model} />
      </div>
      {view}
    </div>
  )
}

export function PhoneSidebar({ model }: { model: Model }) {
  const navRef = useRef<HTMLElement | null>(null)
  const [ready, setReady] = useState(() => model.drawerShown.get())
  const safeEdges = useSignal(model.safeEdges)
  const posStyle = useComputed(() => drawerPositionStyle(model))

  useDrawerSlideRef(model, navRef)

  useEffect(() => {
    if (ready) return
    const stopSettled = whenSettled(() => setReady(true))
    const stopShown = effect(() => {
      if (model.drawerShown.get()) setReady(true)
    })
    return () => {
      stopSettled?.()
      stopShown()
    }
  }, [model, ready])

  useEffect(() => {
    const node = navRef.current
    if (!node) return
    const barsActive = derive(() => model.phone.get() && model.drawerOpen.get() && !model.drawer.moving())
    const stopBars = syncBarSurface(model.systemBars, () => barsActive.get(), node)
    const stopFocus = effect(() => {
      if (model.drawerOpen.get() || model.drawer.moving()) return
      const active = document.activeElement
      if (active instanceof HTMLElement && node.contains(active)) active.blur()
    })
    return () => {
      stopBars?.()
      stopFocus()
    }
  }, [model])

  return (
    <nav
      ref={navRef}
      aria-label="Sidebar"
      data-part="sidebar"
      className={['ui-rail', safeEdges].filter(Boolean).join(' ')}
      style={{
        display: 'flex',
        height: '100%',
        width: '100%',
        flexDirection: 'column',
        ...posStyle,
      }}
    >
      {ready ? <PhoneList model={model} /> : null}
    </nav>
  )
}

export function Sidebar({ model, screen }: { model: Model; screen: Built | undefined }) {
  const navRef = useRef<HTMLElement | null>(null)
  const posStyle = useComputed(() => drawerPositionStyle(model))
  const screenNav = screen?.nav

  useDrawerSlideRef(model, navRef)

  return (
    <nav
      ref={navRef}
      aria-label="Sidebar"
      data-part="sidebar"
      className="ui-rail"
      style={{
        display: 'flex',
        height: '100%',
        width: 288,
        flexShrink: 0,
        flexDirection: 'column',
        padding: 8,
        boxSizing: 'border-box',
        ...posStyle,
      }}
    >
      <AppList model={model} hidden={Boolean(screenNav)} />
      {screenNav ? <ScreenList model={model} nav={screenNav} /> : null}
    </nav>
  )
}
