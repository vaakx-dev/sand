import { sig, useSignal } from '@sand/reactive'
import { DomBridge, mountReact, useSandTheme } from '@sand/ui'
import type { Context, ReactElement } from 'react'
import { createPortal, flushSync } from 'react-dom'

const portals = sig<ReactElement[]>([])
let nextId = 0
let leases = 0
let unmount: (() => void) | undefined

function PluginRoot() {
  return useSignal(portals)
}

function View({ host, tree }: { host: HTMLElement; tree: ReactElement }) {
  const { mode } = useSandTheme()
  return createPortal(<div className="contents" data-sand-theme={mode}>{tree}</div>, host)
}

export function retainViews() {
  unmount ??= flushSync(() => mountReact(<PluginRoot />, document.createElement('div')))
  leases++
  return () => {
    if (--leases) return
    unmount?.()
    unmount = undefined
  }
}

export function mountView(root: HTMLElement, tree: ReactElement, bridge: Context<typeof DomBridge | null>) {
  const release = retainViews()
  const view = <View key={++nextId} host={root} tree={<bridge.Provider value={DomBridge}>{tree}</bridge.Provider>} />
  flushSync(() => portals.update(current => [...current, view]))
  return () => {
    flushSync(() => portals.update(current => current.filter(item => item !== view)))
    release()
  }
}
