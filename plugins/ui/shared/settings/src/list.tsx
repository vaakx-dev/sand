import { onIntent, useComputed, useSignal } from '@sand/reactive'
import { DomBridge, EmptyState, Input, ListRow, Section, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SettingsGroup, SettingsPage } from './contract'
import { groupOf, groups, type Found, type PageStore } from './pages'

export interface ListParts {
  store: PageStore
  current(): string | undefined
  choose(id: string, item?: string): void
  prefetch(page: SettingsPage): void
  phone: boolean
  scroll?: { read(): number; save(top: number): void }
}

export const listLabel = 'Settings pages'

function KitIcon({ kit, name, size }: { kit: Kit; name: string; size?: 'sm' | 'md' }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const el = kit.icon(name, size)
      container.appendChild(el)
      return () => el.remove()
    },
    [kit, name, size],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function PageButton({ kit, page, parts }: { kit: Kit; page: SettingsPage; parts: ListParts }) {
  const { tokens } = useSandTheme()
  const { store, current, choose, prefetch, phone } = parts
  const active = useComputed(() => {
    const shown = current()
    return shown === page.id || store.pages.get().some(other => other.id === shown && other.parent === page.id)
  })
  const dot = useComputed(() => page.dot?.() ?? false)
  const summary = useComputed(() => page.summary?.() ?? '')
  const intent = useMemo(() => onIntent(() => prefetch(page)), [prefetch, page])

  if (phone) {
    return (
      <div onPointerEnter={intent.onPointerEnter} onFocus={intent.onFocusIn}>
        <ListRow
          title={page.label}
          subtitle={summary || undefined}
          leading={<KitIcon kit={kit} name={page.icon ?? 'gear'} size="md" />}
          trailing={
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {dot ? <span style={{ width: 7, height: 7, borderRadius: 9999, backgroundColor: tokens.accentBg }} /> : null}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={tokens.colorMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </div>
          }
          onClick={() => choose(page.id)}
        />
      </div>
    )
  }

  return (
    <button
      type="button"
      aria-current={active ? 'page' : 'false'}
      className="ui-row"
      style={{
        display: 'flex',
        width: '100%',
        flexShrink: 0,
        alignItems: 'center',
        gap: 8,
        height: 32,
        padding: '0 8px',
        borderRadius: 6,
        border: 'none',
        cursor: 'pointer',
        fontSize: 14,
        fontWeight: 500,
        textAlign: 'left',
        backgroundColor: active ? tokens.backgroundHover : 'transparent',
        color: active ? tokens.color : tokens.colorSubtle,
      }}
      onClick={() => choose(page.id)}
      onPointerEnter={intent.onPointerEnter}
      onFocus={intent.onFocusIn}
    >
      <span style={{ display: 'inline-flex', flexShrink: 0, color: active ? tokens.color : tokens.colorMuted }}>
        <KitIcon kit={kit} name={page.icon ?? 'gear'} />
      </span>
      <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{page.label}</span>
      {dot ? <span style={{ width: 7, height: 7, borderRadius: 9999, backgroundColor: tokens.accentBg, flexShrink: 0 }} /> : null}
    </button>
  )
}

function ResultButton({ kit, found, parts, clear }: { kit: Kit; found: Found; parts: ListParts; clear: () => void }) {
  const { tokens } = useSandTheme()
  const { choose, prefetch, phone } = parts
  const intent = useMemo(() => onIntent(() => prefetch(found.page)), [prefetch, found.page])

  return (
    <button
      type="button"
      className="ui-row"
      style={{
        display: 'flex',
        width: '100%',
        flexShrink: 0,
        alignItems: 'center',
        gap: 8,
        padding: phone ? '10px 10px' : '6px 8px',
        borderRadius: 6,
        border: 'none',
        cursor: 'pointer',
        textAlign: 'left',
        backgroundColor: 'transparent',
        color: tokens.color,
        fontSize: 14,
      }}
      onClick={() => {
        clear()
        choose(found.page.id, found.item)
      }}
      onPointerEnter={intent.onPointerEnter}
      onFocus={intent.onFocusIn}
    >
      <span style={{ display: 'inline-flex', flexShrink: 0, color: tokens.colorMuted }}>
        <KitIcon kit={kit} name={found.page.icon ?? 'gear'} />
      </span>
      <div style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column', textAlign: 'left' }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{found.label}</span>
        {found.place ? <span style={{ fontSize: 12, color: tokens.colorMuted }}>{found.place}</span> : null}
      </div>
    </button>
  )
}

export function SettingsList({ kit, parts }: { kit: Kit; parts: ListParts }) {
  const { tokens } = useSandTheme()
  const { store, choose, phone, scroll } = parts
  const [query, setQuery] = useState('')
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const allPages = useSignal(store.pages)

  const searching = query.trim().length > 0
  const results = useMemo(() => (searching ? store.search(query) : []), [searching, store, query, allPages])
  const topPages = useMemo(() => allPages.filter(page => !page.parent), [allPages])
  const clear = useCallback(() => setQuery(''), [])

  useEffect(() => {
    if (!scroll || !scrollerRef.current) return
    scrollerRef.current.scrollTop = scroll.read()
  }, [scroll])

  return (
    <nav
      aria-label={listLabel}
      style={{
        display: 'flex',
        minHeight: 0,
        flex: 1,
        flexDirection: 'column',
        padding: phone ? '8px 16px 0 16px' : '0',
      }}
    >
      <div style={{ paddingBottom: 8, flexShrink: 0 }}>
        <Input
          placeholder="Search settings"
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape' && query) {
              event.preventDefault()
              clear()
            } else if (event.key === 'Enter' && results[0]) {
              event.preventDefault()
              const first = results[0]
              clear()
              choose(first.page.id, first.item)
            }
          }}
        />
      </div>
      <div
        ref={scrollerRef}
        style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column', overflowY: 'auto' }}
        onScroll={event => scroll?.save(event.currentTarget.scrollTop)}
      >
        {searching ? (
          <div style={{ display: 'flex', flexDirection: 'column', paddingTop: 8, gap: 1 }}>
            {results.map(found => (
              <ResultButton key={found.key} kit={kit} found={found} parts={parts} clear={clear} />
            ))}
            {results.length === 0 ? (
              <div style={{ padding: '0 8px' }}>
                <EmptyState title='No matching settings. Try a shorter or different word, like "theme" or "notifications".' />
              </div>
            ) : null}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? 20 : 0, paddingTop: phone ? 8 : 0, paddingBottom: phone ? 16 : 8 }}>
            {groups.map((group, index) => {
              const members = topPages.filter(page => groupOf(page) === (group.id as SettingsGroup))
              if (members.length === 0) return null
              if (phone) {
                return (
                  <Section key={group.id} title={group.label ?? 'General'}>
                    {members.map(page => (
                      <PageButton key={page.id} kit={kit} page={page} parts={parts} />
                    ))}
                  </Section>
                )
              }
              return (
                <div key={group.id} style={{ display: 'flex', flexDirection: 'column' }}>
                  {index > 0 ? <div role="separator" style={{ height: 1, margin: '8px 4px', backgroundColor: tokens.borderColor }} /> : null}
                  {group.label ? (
                    <h2 style={{ margin: 0, padding: '4px 8px', fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: tokens.colorMuted }}>
                      {group.label}
                    </h2>
                  ) : null}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    {members.map(page => (
                      <PageButton key={page.id} kit={kit} page={page} parts={parts} />
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </nav>
  )
}
