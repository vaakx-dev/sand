import { collectScope, disposeAll, effect, sig, untrack, useSignal, type Sig } from '@sand/reactive'
import { Banner, Button, DomBridge, EmptyState, FaceMark, Input, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { SheetLook, Shell } from '@sand/ui-shell/contract'
import { useCallback, useEffect, useRef } from 'react'
import type { PaletteCard, PaletteExcerpt, PaletteItem, PalettePage, PaletteReview } from '../contract'
import { pageModel, type PageModel } from './model'
import type { PageMemory, PageNav } from './nav'
import type { Used } from './rank'
import { wide } from './wide'

const pageNav = (stack: Sig<PalettePage[]>, fail: (error: unknown) => void): PageNav => {
  const held = new Set<PalettePage>()
  const memories = new WeakMap<PalettePage, PageMemory>()
  const top = () => stack.get().at(-1)
  const locked = () => {
    const page = top()
    return page !== undefined && held.has(page)
  }
  return {
    trail: () => stack.get(),
    push: page => stack.set([...stack.get(), page]),
    back(to = stack.get().length - 2) {
      if (to >= 0 && !locked()) stack.set(stack.get().slice(0, to + 1))
    },
    close(page) {
      if (!page || top() === page) stack.set([])
    },
    fail,
    isTop: page => top() === page,
    hold(page) {
      held.add(page)
      return () => void held.delete(page)
    },
    memory(page) {
      const memory = memories.get(page) ?? {}
      memories.set(page, memory)
      return memory
    },
  }
}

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

function KitAvatar({ kit, name, look }: { kit: Kit; name: string; look?: PaletteItem['avatarIcon'] }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const el = kit.projectIcon(name, look)
      container.appendChild(el)
      return () => el.remove()
    },
    [kit, name, look],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function KitRowBody({ kit, item }: { kit: Kit; item: PaletteItem }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      if (!item.row) return
      const el = kit.rowBody(item.row)
      container.appendChild(el)
      return () => el.remove()
    },
    [kit, item],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function ExcerptLine({ excerpt }: { excerpt: PaletteExcerpt }) {
  const { tokens } = useSandTheme()
  const parts: React.ReactNode[] = []
  let cursor = 0
  for (const [start, end] of excerpt.marks) {
    if (start > cursor) parts.push(excerpt.text.slice(cursor, start))
    parts.push(
      <mark
        key={`${start}-${end}`}
        style={{ backgroundColor: 'rgba(255, 255, 255, 0.14)', color: tokens.color, borderRadius: 3, padding: '0 2px' }}
      >
        {excerpt.text.slice(start, end)}
      </mark>,
    )
    cursor = end
  }
  if (cursor < excerpt.text.length) parts.push(excerpt.text.slice(cursor))
  return (
    <span style={{ fontSize: 12, color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {parts}
    </span>
  )
}

function handlePageKeyDown(event: KeyboardEvent, model: PageModel) {
  if (event.isComposing) return
  if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) return
  const caretAtEnd =
    !(event.target instanceof HTMLInputElement) || event.target.selectionStart === event.target.value.length
  if (event.key === 'ArrowRight' && !event.shiftKey && caretAtEnd && model.openActions()) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    model.box.next()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    model.box.prev()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    model.enter()
  } else if (event.key === 'Backspace' && model.nested && !(event.target instanceof HTMLInputElement && event.target.value)) {
    event.preventDefault()
    event.stopPropagation()
    model.nav.back()
  }
}

function PaletteHead({ kit, model, look }: { kit: Kit; model: PageModel; look: SheetLook }) {
  const { tokens } = useSandTheme()
  const text = useSignal(model.text)
  const fills = useSignal(model.fills)
  const busy = useSignal(model.busy)
  const action = useSignal(model.action)
  const searching = useSignal(model.searching)
  const isWide = useSignal(wide)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (model.page.review) return
    if (model.page.browse && !searching && !isWide) return
    inputRef.current?.focus()
  }, [model.page, searching, isWide, fills])

  const backBtn = model.nested ? (
    <button
      type="button"
      aria-label="Back"
      title="Back"
      style={{
        display: 'inline-flex',
        height: 28,
        width: 28,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        border: 'none',
        cursor: 'pointer',
        backgroundColor: 'transparent',
        color: tokens.colorMuted,
      }}
      onClick={() => model.nav.back()}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="m15 18-6-6 6-6" />
      </svg>
    </button>
  ) : null

  if (look === 'form') {
    return (
      <div
        style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}
        onKeyDown={event => handlePageKeyDown(event.nativeEvent, model)}
      >
        {backBtn}
        {model.page.review ? (
          <span style={{ fontSize: 14, fontWeight: 600, color: tokens.color }}>{model.page.title}</span>
        ) : (
          <>
            <span style={{ fontSize: 13, fontWeight: 500, color: tokens.colorMuted, flexShrink: 0 }}>{model.page.title}</span>
            <Input
              ref={inputRef}
              value={text}
              placeholder={model.page.field?.placeholder ?? model.page.placeholder ?? 'Type…'}
              onChange={event => model.text.set(event.target.value)}
            />
            {action ? (
              <Button size="sm" variant="primary" disabled={!action.enabled || busy} onClick={() => void model.submit()}>
                {action.label}
              </Button>
            ) : null}
          </>
        )}
      </div>
    )
  }

  return (
    <div
      style={{
        display: 'flex',
        flexShrink: 0,
        flexDirection: 'column',
        backgroundColor: tokens.backgroundStrong,
        borderBottom: `1px solid ${tokens.borderColor}`,
      }}
      onKeyDown={event => handlePageKeyDown(event.nativeEvent, model)}
    >
      {model.page.browse && (!searching || isWide) ? (
        <div style={{ display: 'flex', minHeight: 40, alignItems: 'center', gap: 8, padding: '8px 12px 4px 12px' }}>
          {backBtn}
          <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: tokens.color }}>{model.page.title}</span>
          {!searching && !isWide ? (
            <button
              type="button"
              aria-label={model.page.placeholder ?? 'Search'}
              style={{
                display: 'inline-flex',
                height: 32,
                width: 32,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 6,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: 'transparent',
                color: tokens.colorMuted,
              }}
              onClick={() => model.searching.set(true)}
            >
              <KitIcon kit={kit} name="search" size="md" />
            </button>
          ) : null}
        </div>
      ) : null}
      {!model.page.browse || searching || isWide ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px' }}>
          {!model.page.browse ? backBtn : null}
          {!model.page.browse && model.nested ? (
            <span style={{ fontSize: 12, fontWeight: 500, color: tokens.colorMuted, flexShrink: 0 }}>{model.page.title}</span>
          ) : null}
          <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}>
            <span style={{ display: 'inline-flex', flexShrink: 0, color: tokens.colorMuted }}>
              <KitIcon kit={kit} name="search" />
            </span>
            <input
              ref={inputRef}
              type="text"
              value={text}
              placeholder={model.page.placeholder ?? 'Search…'}
              aria-label={model.page.placeholder ?? model.page.title}
              style={{
                flex: 1,
                minWidth: 0,
                height: 32,
                border: 'none',
                outline: 'none',
                backgroundColor: 'transparent',
                color: tokens.color,
                fontSize: 14,
              }}
              onChange={event => model.text.set(event.target.value)}
            />
          </div>
          {!isWide ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (model.page.browse) {
                  model.text.set('')
                  model.searching.set(false)
                } else {
                  model.nav.close()
                }
              }}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function PaletteCardView({ kit, card }: { kit: Kit; card: PaletteCard }) {
  const { tokens } = useSandTheme()
  return (
    <div
      style={{
        margin: '8px 8px 4px 8px',
        padding: '10px 12px',
        borderRadius: 6,
        backgroundColor: tokens.backgroundStrong,
        border: `1px solid ${card.warn ? tokens.warning : tokens.borderColor}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      {card.label ? <span style={{ fontSize: 11, fontWeight: 600, color: tokens.colorMuted }}>{card.label}</span> : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {card.icon ? <KitIcon kit={kit} name={card.icon} /> : null}
        <span
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: card.warn ? tokens.warning : tokens.color,
            fontFamily: card.mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined,
          }}
        >
          {card.title}
        </span>
      </div>
      {card.detail ? <span style={{ fontSize: 12, color: tokens.colorMuted }}>{card.detail}</span> : null}
    </div>
  )
}

function PaletteReviewView({ review, model }: { review: PaletteReview; model: PageModel }) {
  const { tokens } = useSandTheme()
  const busy = useSignal(model.busy)
  const progress = useSignal(model.progress)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 12 }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          borderRadius: 6,
          padding: 12,
          backgroundColor: tokens.backgroundStrong,
          border: `1px solid ${tokens.borderColor}`,
        }}
      >
        {review.rows.map((row, index) => (
          <div key={index} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ fontSize: 12, color: tokens.colorMuted }}>{row.label}</span>
            <span
              style={{
                fontSize: 13,
                color: tokens.color,
                fontFamily: row.mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined,
              }}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>
      {progress ? <span style={{ fontSize: 12, color: tokens.colorMuted }}>{progress}</span> : null}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button variant="primary" disabled={busy} onClick={() => void model.confirm()}>
          {review.action}
        </Button>
      </div>
    </div>
  )
}

function PaletteRowItem({
  kit,
  item,
  position,
  model,
}: {
  kit: Kit
  item: PaletteItem
  position: number
  model: PageModel
}) {
  const { tokens } = useSandTheme()
  const selected = useSignal(model.box.selected)
  const isSelected = selected === position
  const rowRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (isSelected) rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [isSelected])

  return (
    <button
      ref={rowRef}
      type="button"
      role="option"
      aria-selected={isSelected}
      disabled={item.disabled}
      style={{
        display: 'flex',
        width: '100%',
        alignItems: 'center',
        gap: 8,
        padding: item.nested ? '6px 8px 6px 24px' : '7px 8px',
        borderRadius: 6,
        border: 'none',
        cursor: item.disabled ? 'default' : 'pointer',
        textAlign: 'left',
        opacity: item.disabled ? 0.5 : 1,
        backgroundColor: isSelected ? tokens.backgroundHover : 'transparent',
        color: item.danger ? tokens.danger : tokens.color,
        fontSize: 13,
      }}
      onMouseEnter={() => model.box.select(position)}
      onClick={() => model.box.choose(position)}
    >
      {item.row ? (
        <KitRowBody kit={kit} item={item} />
      ) : (
        <>
          {item.face ? (
            <FaceMark id={item.face.id} tint={item.face.tint} size={16} />
          ) : item.avatar ? (
            <KitAvatar kit={kit} name={item.avatar} look={item.avatarIcon} />
          ) : item.icon ? (
            <span style={{ display: 'inline-flex', flexShrink: 0, color: item.danger ? tokens.danger : tokens.colorMuted }}>
              <KitIcon kit={kit} name={item.icon} />
            </span>
          ) : null}
          <div style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column', gap: 1 }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>{item.label}</span>
            {item.excerpt ? (
              <ExcerptLine excerpt={item.excerpt} />
            ) : item.detail ? (
              <span style={{ fontSize: 12, color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.detail}
              </span>
            ) : null}
          </div>
          {item.meta ? <span style={{ fontSize: 12, color: tokens.colorMuted, flexShrink: 0 }}>{item.meta}</span> : null}
          {item.actions?.length ? (
            <span style={{ fontSize: 11, color: tokens.colorMuted, flexShrink: 0 }}>→</span>
          ) : null}
        </>
      )}
    </button>
  )
}

function PaletteBody({ kit, model, look }: { kit: Kit; model: PageModel; look: SheetLook }) {
  const { tokens } = useSandTheme()
  const rows = useSignal(model.rows)
  const failure = useSignal(model.failure)
  const card = useSignal(model.card)
  const empty = useSignal(model.empty)
  const waiting = useSignal(model.late.waiting)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (model.page.review) bodyRef.current?.focus()
  }, [model.page.review])

  return (
    <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}>
      <div
        ref={bodyRef}
        tabIndex={-1}
        role="listbox"
        style={{
          display: 'flex',
          minHeight: 0,
          flex: 1,
          flexDirection: 'column',
          outline: 'none',
          overflowY: look === 'form' ? undefined : 'auto',
          overscrollBehavior: 'contain',
          padding: look === 'form' ? 0 : '4px 8px 8px 8px',
        }}
        onKeyDown={event => handlePageKeyDown(event.nativeEvent, model)}
      >
        {failure && !model.page.review ? <Banner tone="danger" title={failure} /> : null}
        {card ? <PaletteCardView kit={kit} card={card} /> : null}
        {model.page.review ? <PaletteReviewView review={model.page.review} model={model} /> : null}
        {failure && model.page.review ? <Banner tone="danger" title={failure} /> : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {rows.map(entry => {
            if ('group' in entry) {
              return (
                <h2
                  key={entry.key}
                  style={{
                    margin: 0,
                    padding: '10px 8px 4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                    color: tokens.colorMuted,
                  }}
                >
                  {entry.group}
                </h2>
              )
            }
            return <PaletteRowItem key={entry.key} kit={kit} item={entry.item} position={entry.position} model={model} />
          })}
        </div>
        {empty ? (
          <div style={{ padding: '12px 8px' }}>
            <EmptyState title={empty} />
          </div>
        ) : null}
      </div>
      {model.late.shown && waiting ? (
        <div
          aria-live="polite"
          style={{
            display: 'flex',
            height: 32,
            flexShrink: 0,
            alignItems: 'center',
            padding: '0 16px',
            fontSize: 12,
            color: tokens.colorMuted,
            borderTop: `1px solid ${tokens.borderColor}`,
          }}
        >
          {waiting}
        </div>
      ) : null}
    </div>
  )
}

interface SheetParts {
  kit: Kit
  shell: Shell
  stack: Sig<PalettePage[]>
  sourcesVersion: Sig<number>
  query(): string
  used: Used
  fail(error: unknown): void
}

const shownModel = ({ kit, stack, sourcesVersion, query, used, fail }: SheetParts) => {
  const nav = pageNav(stack, fail)
  const model = sig<PageModel | undefined>(undefined)
  let opening = true
  effect(() => {
    const page = stack.get().at(-1)
    if (!page) {
      opening = true
      return model.set(undefined)
    }
    const initial = opening ? untrack(query) : ''
    opening = false
    const { value, scope } = collectScope(() => untrack(() => pageModel({ kit, page, nav, initial, used, sourcesVersion })))
    model.set(value)
    return () => disposeAll(scope)
  })
  return model
}

const lookOf = (page: PalettePage): SheetLook => {
  if (page.browse) return 'list'
  return page.field || page.review ? 'form' : 'search'
}

function LiveHead({ kit, modelSig, look }: { kit: Kit; modelSig: Sig<PageModel | undefined>; look: SheetLook }) {
  const model = useSignal(modelSig)
  if (!model) return null
  return <PaletteHead kit={kit} model={model} look={look} />
}

function LiveBody({ kit, modelSig, look }: { kit: Kit; modelSig: Sig<PageModel | undefined>; look: SheetLook }) {
  const model = useSignal(modelSig)
  if (!model) return null
  return <PaletteBody kit={kit} model={model} look={look} />
}

export const searchSheet = (parts: SheetParts) => {
  const { kit, shell, stack } = parts
  const model = shownModel(parts)
  const first = stack.map(pages => pages[0])
  effect(() => {
    const page = first.get()
    if (!page) return
    const look = lookOf(page)
    const handle = untrack(() =>
      shell.sheet({
        label: page.title,
        look,
        onClose() {
          if (stack.get().length) stack.set([])
        },
        head: () => <LiveHead kit={kit} modelSig={model} look={look} />,
        body: () => <LiveBody kit={kit} modelSig={model} look={look} />,
      }),
    )
    return () => handle.close()
  })
}
