import { collectScope, derive, disposeAll, untrack } from '@sand/reactive'
import { isDomNode } from '@sand/ui'
import type { Dispose } from 'drydock'
import { screenKey } from './address'
import type { Route, RouteSpec, Screen, ScreenNav, ShellChild, ShellElement } from './contract'

type Title = (text: string | (() => string)) => ShellElement

export interface Nav {
  label: string
  body: ShellElement
}

export interface Built {
  key: string
  spec: RouteSpec
  head: ShellChild
  main: ShellElement
  nav?: Nav
  back?: Screen['back']
  ready(): boolean
  split: boolean
  column: boolean
  scope: Dispose[]
}

const navOf = ({ label, render }: ScreenNav): Nav => ({ label, body: render() })

const headOf = (head: ShellChild, title: Title): ShellChild => {
  if (typeof head === 'string') return head ? title(head) : null
  if (typeof head === 'function') return title(head as () => string)
  return head
}

export const screenCache = (specFor: (kind: string) => RouteSpec | undefined, routeOf: (key: string) => Route | undefined, title: Title) => {
  const built = new Map<string, Built>()

  const drop = (entry: Built) => {
    built.delete(entry.key)
    disposeAll(entry.scope)
    if (isDomNode(entry.main) && entry.main.parentNode) entry.main.parentNode.removeChild(entry.main)
  }

  const create = (key: string, spec: RouteSpec, first: Route): Built => {
    const { value, scope } = collectScope(() => {
      let last = first
      const route = derive(() => (last = routeOf(key) ?? last))
      const screen = spec.render(() => route.get())
      return {
        head: headOf(screen.head(), title),
        main: screen.main(),
        ...(screen.nav && { nav: navOf(screen.nav) }),
        ...(screen.back && { back: screen.back }),
        ready: screen.ready ?? (() => true),
        split: Boolean(screen.split),
        column: Boolean(screen.column),
      }
    })
    return { key, spec, ...value, scope }
  }

  const get = (route: Route) => {
    const spec = specFor(route.kind)
    if (!spec) return undefined
    return untrack(() => {
      const key = screenKey(route)
      const found = built.get(key)
      if (found?.spec === spec) return found
      if (found) drop(found)
      const made = create(key, spec, route)
      built.set(key, made)
      return made
    })
  }

  const keep = (keys: Set<string>) => {
    for (const entry of [...built.values()]) if (!keys.has(entry.key)) drop(entry)
  }

  return { get, keep, clear: () => keep(new Set()) }
}

export type Screens = ReturnType<typeof screenCache>
