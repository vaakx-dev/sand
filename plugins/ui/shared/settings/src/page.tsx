import { effect, untrack, useComputed, useSignal, type Derive, type Lazy } from '@sand/reactive'
import { HybridNode, useSandTheme } from '@sand/ui'
import { useEffect, useMemo, useRef } from 'react'
import { settingAttribute, type SettingsBody, type SettingsPage } from './contract'
import { whenFound } from './integrations/appear'
import type { PageLoads } from './load'
import type { PageStore } from './pages'

export interface PageParts {
  store: PageStore
  loads: PageLoads
  page: Derive<SettingsPage | undefined>
}

const WAIT_MS = 3000
const FLASH_MS = 1600

const flash = (row: Element, color: string) => {
  row.scrollIntoView({ block: 'center', behavior: 'smooth' })
  row.animate(
    [
      { backgroundColor: color, boxShadow: `0 0 0 6px ${color}`, borderRadius: '8px' },
      { backgroundColor: 'transparent', boxShadow: '0 0 0 6px transparent', borderRadius: '8px' },
    ],
    { duration: FLASH_MS, easing: 'ease-out' },
  )
}

function LazyBody({ loads, load }: { loads: PageLoads; load: Lazy<SettingsBody> }) {
  const body = useComputed(() => loads.value(load))
  const rendered = useMemo(() => body?.() ?? null, [body])
  return <HybridNode value={rendered} />
}

export function SettingsPageView({ store, loads, page }: PageParts) {
  const { tokens } = useSandTheme()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const shown = useSignal(page)
  const sectionsAbove = useComputed(() => (shown ? store.sectionsOf(shown.id).filter(section => (section.order ?? 0) < 0) : []))
  const sectionsBelow = useComputed(() => (shown ? store.sectionsOf(shown.id).filter(section => (section.order ?? 0) >= 0) : []))

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    let stopFind: (() => void) | undefined
    const stop = effect(() => {
      const current = page.get()
      if (!loads.ready(current)) return
      const wanted = store.target.get()
      if (!wanted || wanted.page !== current?.id) return
      untrack(() => store.target.set(undefined))
      const flashColor = `color-mix(in srgb, ${tokens.color} 12%, transparent)`
      requestAnimationFrame(() => {
        stopFind?.()
        stopFind = whenFound(root, `[${settingAttribute}="${CSS.escape(wanted.item)}"]`, node => flash(node, flashColor), WAIT_MS)
      })
    })
    return () => {
      stop()
      stopFind?.()
    }
  }, [loads, page, store, tokens.color])

  return (
    <div
      ref={rootRef}
      data-part="settings"
      style={{
        display: 'flex',
        minHeight: 0,
        minWidth: 0,
        flex: 1,
        flexDirection: 'column',
        backgroundColor: tokens.background,
      }}
    >
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 24px 32px 24px' }}>
        <div style={{ margin: '0 auto', maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 20 }}>
          {shown ? (
            <>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600, color: tokens.color }}>{shown.label}</h1>
              {sectionsAbove.map(section => (
                <LazyBody key={section.id} loads={loads} load={section.body} />
              ))}
              <LazyBody key={shown.id} loads={loads} load={shown.body} />
              {sectionsBelow.map(section => (
                <LazyBody key={section.id} loads={loads} load={section.body} />
              ))}
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
