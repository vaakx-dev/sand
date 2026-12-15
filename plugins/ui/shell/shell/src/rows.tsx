import { effect, onIntent, useComputed, useSignal } from '@sand/reactive'
import { useSandTheme } from '@sand/ui'
import type { ContextMenu, HeadingAction } from '@sand/ui-kit/contract'
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Fold, GroupAction, MenuAction, NavItem, ShellGroup, ShellRow, ShellSection } from './contract'
import type { Model } from './model'

interface RowLook {
  phone: boolean
  window?: RowWindow
}

const overscan = 100

export class RowWindow {
  private rows = new Map<Element, (near: boolean) => void>()
  private observer?: IntersectionObserver

  constructor(private root: { current: HTMLElement | null }) {}

  watch(node: HTMLElement, update: (near: boolean) => void) {
    const root = this.root.current
    if (!root || typeof IntersectionObserver === 'undefined') return update(true)
    const bounds = root.getBoundingClientRect()
    const row = node.getBoundingClientRect()
    if (row.top <= bounds.bottom + overscan && row.bottom >= bounds.top - overscan) update(true)
    this.observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) this.rows.get(entry.target)?.(entry.isIntersecting)
    }, { root, rootMargin: overscan + 'px 0px' })
    this.rows.set(node, update)
    this.observer.observe(node)
    return () => {
      this.observer?.unobserve(node)
      this.rows.delete(node)
    }
  }
}

const activate = (model: Model, item: NavItem) => (item.to ? model.open(item.to) : item.run())
const prefetch = (model: Model, item: NavItem) => (item.to ? model.prefetch(item.to) : item.prefetch?.())

const offscreenRow: CSSProperties = { contentVisibility: 'auto', containIntrinsicBlockSize: 'auto 44px' }

export function Brand({ model, phone }: { model: Model; phone: boolean }) {
  const { tokens } = useSandTheme()
  const icon = model.kit.appIcon(18)
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        paddingLeft: 8,
        paddingRight: 8,
        fontWeight: 600,
        letterSpacing: '-0.02em',
        color: tokens.color,
        fontSize: phone ? 18 : 16,
        height: phone ? undefined : 40,
      }}
    >
      {icon}
      <span>sand</span>
    </div>
  )
}

function NavRowItem({ model, item, phone }: { model: Model; item: NavItem; phone: boolean }) {
  const { tokens } = useSandTheme()
  const current = useComputed(() => {
    if (item.current) return item.current()
    return Boolean(item.to && model.isCurrent(item.to))
  })
  const dot = useComputed(() => item.dot?.() ?? false)
  const count = useComputed(() => item.count?.() ?? 0)
  const summary = useComputed(() => item.summary?.() ?? `${count} ${item.label}`)
  const detail = useComputed(() => item.detail?.())
  const intent = useMemo(() => onIntent(() => prefetch(model, item)), [model, item])

  const icon = model.kit.icon(item.icon)
  const shortcut = !phone && item.keys ? model.kit.shortcutHint(item.keys) : null

  const look = item.look ?? 'row'
  const baseBtn: CSSProperties = {
    display: 'flex',
    width: '100%',
    flexShrink: 0,
    alignItems: 'center',
    height: phone ? 44 : 32,
    paddingLeft: phone ? 12 : 8,
    paddingRight: phone ? 12 : 8,
    gap: phone ? 12 : 8,
    fontSize: 14,
    borderRadius: 6,
    border: 'none',
    cursor: 'pointer',
    boxSizing: 'border-box',
    textAlign: 'left',
  }

  const handlers = {
    onClick: () => activate(model, item),
    onPointerDown: () => prefetch(model, item),
    onPointerEnter: intent.onPointerEnter,
    onFocus: intent.onFocusIn,
  }

  if (look === 'alert' && count > 0) {
    return (
      <button
        type="button"
        aria-current={current ? 'page' : 'false'}
        className="ui-row"
        style={{ ...baseBtn, fontWeight: 500, backgroundColor: tokens.backgroundHover, color: tokens.color }}
        {...handlers}
      >
        <span style={{ display: 'inline-flex', flexShrink: 0, color: tokens.warning }}>
          <span className="ui-status-dot" style={{ backgroundColor: 'currentColor' }} />
        </span>
        <span style={{ flexShrink: 0, fontWeight: 600, whiteSpace: 'nowrap', color: tokens.color }}>{summary}</span>
        {detail ? (
          <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 400, color: tokens.colorMuted }}>
            {`· ${detail}`}
          </span>
        ) : null}
        {shortcut}
      </button>
    )
  }

  if (look === 'field' || look === 'alert') {
    return (
      <button
        type="button"
        data-search="true"
        aria-current={current ? 'page' : 'false'}
        className="ui-input ui-rail-search"
        style={{
          ...baseBtn,
          backgroundColor: tokens.background,
          border: `1px solid ${tokens.borderColor}`,
          color: tokens.colorMuted,
        }}
        {...handlers}
      >
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>
          {icon}
        </span>
        <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 400 }}>
          {item.label}
        </span>
        {shortcut}
      </button>
    )
  }

  return (
    <button
      type="button"
      aria-current={current ? 'page' : 'false'}
      className="ui-row"
      style={{
        ...baseBtn,
        fontWeight: 500,
        backgroundColor: current ? tokens.backgroundHover : 'transparent',
        color: current ? tokens.color : tokens.colorSubtle,
      }}
      {...handlers}
    >
      <span style={{ position: 'relative', display: 'inline-flex', flexShrink: 0, color: current ? tokens.color : tokens.colorMuted }}>
        {icon}
        {dot ? (
          <span
            style={{
              position: 'absolute',
              top: -2,
              right: -2,
              height: 8,
              width: 8,
              borderRadius: 9999,
              backgroundColor: tokens.accentBg,
            }}
          />
        ) : null}
      </span>
      <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
      {shortcut}
    </button>
  )
}

function QuietNavItem({ model, item, phone }: { model: Model; item: NavItem; phone: boolean }) {
  const { tokens } = useSandTheme()
  const current = useComputed(() => {
    if (item.current) return item.current()
    return Boolean(item.to && model.isCurrent(item.to))
  })
  const intent = useMemo(() => onIntent(() => prefetch(model, item)), [model, item])
  const icon = model.kit.icon(item.icon)

  return (
    <button
      type="button"
      aria-current={current ? 'page' : 'false'}
      className="ui-row"
      style={{
        display: 'flex',
        width: '100%',
        flexShrink: 0,
        alignItems: 'center',
        height: phone ? 44 : 32,
        paddingLeft: phone ? 12 : 8,
        paddingRight: phone ? 12 : 8,
        gap: phone ? 12 : 8,
        fontSize: 14,
        borderRadius: 6,
        border: 'none',
        cursor: 'pointer',
        backgroundColor: current ? tokens.backgroundHover : 'transparent',
        color: current ? tokens.color : tokens.colorSubtle,
        textAlign: 'left',
      }}
      onClick={() => activate(model, item)}
      onPointerDown={() => prefetch(model, item)}
      onPointerEnter={intent.onPointerEnter}
      onFocus={intent.onFocusIn}
    >
      <span style={{ display: 'inline-flex', flexShrink: 0, color: current ? tokens.color : tokens.colorMuted }}>
        {icon}
      </span>
      <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 400 }}>
        {item.label}
      </span>
    </button>
  )
}

function FootButton({ model, item }: { model: Model; item: NavItem }) {
  const { tokens } = useSandTheme()
  const current = useComputed(() => {
    if (item.current) return item.current()
    return Boolean(item.to && model.isCurrent(item.to))
  })
  const dot = useComputed(() => item.dot?.() ?? false)
  const intent = useMemo(() => onIntent(() => prefetch(model, item)), [model, item])
  const icon = model.kit.icon(item.icon, 16)

  return (
    <button
      type="button"
      title={item.label}
      aria-label={item.label}
      aria-current={current ? 'page' : 'false'}
      className="ui-icon-btn"
      style={{
        position: 'relative',
        display: 'inline-flex',
        height: 32,
        width: 32,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        border: 'none',
        cursor: 'pointer',
        backgroundColor: current ? tokens.backgroundHover : 'transparent',
        color: current ? tokens.color : tokens.colorMuted,
      }}
      onClick={() => activate(model, item)}
      onPointerDown={() => prefetch(model, item)}
      onPointerEnter={intent.onPointerEnter}
      onFocus={intent.onFocusIn}
    >
      {icon}
      {dot ? (
        <span style={{ position: 'absolute', top: 4, right: 4, height: 8, width: 8, borderRadius: 9999, backgroundColor: tokens.accentBg }} />
      ) : null}
    </button>
  )
}

export function NavList({ model, phone }: { model: Model; phone: boolean }) {
  const items = useComputed(() => model.navs.items.get().filter(item => (item.place ?? 'top') === 'top'))
  return (
    <div className="ui-rail-list" style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingBottom: 4 }}>
      {items.map(item => (
        <NavRowItem key={item.id} model={model} item={item} phone={phone} />
      ))}
    </div>
  )
}

export function QuietNavList({ model, phone }: { model: Model; phone: boolean }) {
  const items = useComputed(() => model.navs.items.get().filter(item => item.place === 'nav'))
  return (
    <div className="ui-rail-list" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {items.map(item => (
        <QuietNavItem key={item.id} model={model} item={item} phone={phone} />
      ))}
    </div>
  )
}

export function FootRow({ model }: { model: Model }) {
  const start = useComputed(() => model.navs.items.get().filter(item => item.place === 'foot'))
  const end = useComputed(() => model.navs.items.get().filter(item => item.place === 'foot-end'))

  return (
    <div className="ui-rail-foot" style={{ marginTop: 4, display: 'flex', flexShrink: 0, alignItems: 'center', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        {start.map(item => (
          <FootButton key={item.id} model={model} item={item} />
        ))}
      </div>
      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
        {end.map(item => (
          <FootButton key={item.id} model={model} item={item} />
        ))}
      </div>
    </div>
  )
}

interface Menued {
  label: string
  menu?(): MenuAction[]
}

const itemMenu = (menu: ContextMenu, item: () => Menued, open: () => void) =>
  menu.target(() => {
    const actions = item().menu?.()
    return actions?.length ? { title: item().label, actions } : undefined
  }, open)

interface ListProps {
  model: Model
  menu: ContextMenu
  look: RowLook
}

const WorkRow = memo(function WorkRow({ model, menu, row, look, current, onMount }: ListProps & {
  row: () => ShellRow
  current: boolean | (() => boolean)
  onMount?(node: HTMLButtonElement): void
}) {
  const { workRow, rowBody } = model.kit
  const body = useMemo(() => rowBody(row, { large: look.phone }), [rowBody, row, look.phone])
  const target = itemMenu(menu, row, () => model.open(row().to))
  const el = workRow(
    {
      current,
      onMount,
      large: look.phone,
      ...target,
      onPointerDown: event => {
        model.prefetch(row().to)
        target.onPointerDown?.(event)
      },
    },
    body,
  )
  return look.phone ? el : <div style={offscreenRow}>{el}</div>
})

function PhoneRow({ row, current, viewport, ...props }: ListProps & { row: () => ShellRow; current: boolean; viewport: RowWindow }) {
  const [near, setNear] = useState(false)
  const [focused, setFocused] = useState(false)
  const watch = useCallback((node: HTMLDivElement | null) => {
    if (node) return viewport.watch(node, setNear)
  }, [viewport])
  const item = row()
  const restoreFocus = useRef(false)
  const onMount = useCallback((node: HTMLButtonElement) => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    node.focus()
  }, [])
  const stacked = item.place || item.detail || item.trail
  return (
    <div ref={watch} style={{ display: 'flex' }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      {near || focused ? (
        <WorkRow {...props} current={current} row={row} onMount={onMount} />
      ) : (
        <button
          type="button"
          aria-current={current ? 'page' : 'false'}
          className="w-full truncate text-left text-sm font-medium"
          style={{ height: stacked ? 44 : 40, padding: '4px 8px' }}
          onFocus={() => {
            restoreFocus.current = true
          }}
          onClick={() => props.model.open(item.to)}
        >
          {item.label}
        </button>
      )}
    </div>
  )
}

const ListedRow = memo(function ListedRow({ item, ...props }: ListProps & { item: ShellRow }) {
  const current = useComputed(() => props.model.isCurrent(item.to))
  const row = useCallback(() => item, [item])
  const viewport = props.look.window
  if (viewport) return <PhoneRow {...props} row={row} current={current} viewport={viewport} />
  return <WorkRow {...props} row={row} current={current} />
})

function SingleRow({ model, row }: { model: Model; row: () => ShellRow }) {
  const menu = useMemo(() => model.kit.contextMenu(), [model.kit])
  const phone = useSignal(model.phone)
  return (
    <>
      <WorkRow model={model} menu={menu} row={row} look={{ phone }} current={() => model.isCurrent(row().to)} />
      {menu.view()}
    </>
  )
}

export const singleRow = (model: Model, row: () => ShellRow) => <SingleRow model={model} row={row} />

const workingCount = (rows: ShellRow[]) => rows.filter(row => row.status === 'running').length

interface RowFolder {
  key: string
  name: string
  rows: ShellRow[]
}

const partitionRows = (groupKey: string, rows: ShellRow[]) => {
  const loose: ShellRow[] = []
  const byName = new Map<string, RowFolder>()
  for (const row of rows) {
    const folder = row.folder?.trim()
    if (!folder) {
      loose.push(row)
      continue
    }
    const existing = byName.get(folder)
    if (existing) existing.rows.push(row)
    else byName.set(folder, { key: `${groupKey}/${folder}`, name: folder, rows: [row] })
  }
  return { loose, folders: [...byName.values()] }
}

function WorkingBadge({ count }: { count: number }) {
  const { tokens } = useSandTheme()
  if (!count) return null
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        borderRadius: 4,
        padding: '2px 6px',
        fontSize: 11,
        fontWeight: 500,
        color: tokens.info,
        backgroundColor: 'rgba(56, 189, 248, 0.14)',
      }}
    >
      <span className="ui-status-dot" style={{ backgroundColor: 'currentColor' }} />
      <span className="ui-metric">{`${count} working`}</span>
    </span>
  )
}

function FoldHeading({
  model,
  menu,
  groupKey,
  fold,
  group,
}: {
  model: Model
  menu: ContextMenu
  groupKey: string
  fold: Fold
  group: ShellGroup
}) {
  const { tokens } = useSandTheme()
  const open = useComputed(() => model.foldOpen(groupKey, fold))
  const iconName = group.icon?.(open)
  const mark = iconName ? model.kit.icon(iconName, 'sm') : null
  const chevron = model.kit.icon(open ? 'down' : 'right', 'sm')
  const working = open ? 0 : workingCount(group.rows)

  return (
    <button
      type="button"
      className="ui-section-head"
      aria-expanded={open}
      style={{
        display: 'flex',
        width: '100%',
        minWidth: 0,
        alignItems: 'center',
        gap: 8,
        padding: '8px 8px 4px 8px',
        textAlign: 'left',
        color: tokens.colorMuted,
        backgroundColor: 'transparent',
        border: 'none',
        cursor: 'pointer',
        fontSize: 12,
        fontWeight: 500,
      }}
      onClick={() => model.toggleFold(groupKey)}
      onContextMenu={event => {
        const actions = group.menu?.()
        if (!actions?.length) return
        event.preventDefault()
        menu.openBelow(event.nativeEvent, () => ({ title: group.label, actions }))
      }}
    >
      {iconName ? (
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>
          {mark}
        </span>
      ) : null}
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{group.label}</span>
      <span className="ui-section-meta ui-metric" style={{ color: tokens.colorMuted }}>
        {String(group.rows.length)}
      </span>
      <WorkingBadge count={working} />
      <span style={{ marginLeft: 'auto', display: 'inline-flex' }}>
        {chevron}
      </span>
    </button>
  )
}

function FolderView({ model, menu, folder, look }: { model: Model; menu: ContextMenu; folder: RowFolder; look: RowLook }) {
  const { tokens } = useSandTheme()
  const open = useComputed(() => model.folderOpen(folder.key))
  const folderIcon = model.kit.icon(open ? 'folder-open' : 'folder', 'sm')
  const chevron = model.kit.icon(open ? 'down' : 'right', 'sm')
  const working = open ? 0 : workingCount(folder.rows)

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <button
        type="button"
        data-folder={folder.name}
        aria-expanded={open}
        className="ui-row"
        style={{
          display: 'flex',
          width: '100%',
          minWidth: 0,
          alignItems: 'center',
          gap: 8,
          padding: look.phone ? '8px 8px' : '6px 8px',
          textAlign: 'left',
          fontSize: 12,
          fontWeight: 500,
          color: tokens.colorMuted,
          backgroundColor: 'transparent',
          border: 'none',
          borderRadius: 6,
          cursor: 'pointer',
        }}
        onClick={() => model.toggleFolder(folder.key)}
      >
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>
          {folderIcon}
        </span>
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{folder.name}</span>
        <span className="ui-metric" style={{ color: tokens.colorMuted }}>
          {String(folder.rows.length)}
        </span>
        <WorkingBadge count={working} />
        <span style={{ marginLeft: 'auto', display: 'inline-flex' }}>
          {chevron}
        </span>
      </button>
      {open ? (
        <div className="ui-rail-list" style={{ display: 'flex', flexDirection: 'column', paddingLeft: 12 }}>
          {folder.rows.map(row => (
            <ListedRow key={row.id} model={model} menu={menu} item={row} look={look} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function PlainGroupHeading({ model, menu, group }: { model: Model; menu: ContextMenu; group: ShellGroup }) {
  const action: HeadingAction | undefined = useMemo(() => {
    const raw: GroupAction | undefined = group.action
    if (!raw) return undefined
    return {
      icon: raw.icon,
      label: raw.label,
      onClick: event => ('menu' in raw ? menu.openBelow(event, () => ({ title: group.label, actions: raw.menu() })) : raw.run()),
    }
  }, [group, menu])

  return model.kit.groupHeading(group.label, action)
}

function FoldActionRow({ model, menu, group }: { model: Model; menu: ContextMenu; group: ShellGroup }) {
  const { tokens } = useSandTheme()
  const raw = group.action
  if (!raw) return null
  const icon = model.kit.icon(raw.icon)

  return (
    <button
      type="button"
      className="ui-row"
      style={{
        display: 'flex',
        height: 32,
        width: '100%',
        flexShrink: 0,
        alignItems: 'center',
        gap: 8,
        borderRadius: 6,
        padding: '0 8px',
        fontSize: 14,
        fontWeight: 500,
        color: tokens.colorMuted,
        backgroundColor: 'transparent',
        border: 'none',
        cursor: 'pointer',
      }}
      onClick={event => ('menu' in raw ? menu.openBelow(event.nativeEvent, () => ({ title: group.label, actions: raw.menu() })) : raw.run())}
    >
      <span style={{ display: 'inline-flex', flexShrink: 0 }}>
        {icon}
      </span>
      <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>
        {raw.label}
      </span>
    </button>
  )
}

const GroupView = memo(function GroupView({ model, menu, groupKey: key, group, look }: ListProps & { groupKey: string; group: ShellGroup }) {
  const { tokens } = useSandTheme()
  const shown = useComputed(() => !group.fold || model.foldOpen(key, group.fold))
  const partitioned = useMemo(() => (shown ? partitionRows(key, group.rows) : { loose: [], folders: [] }), [shown, key, group.rows])

  return (
    <div className="ui-rail-group" style={{ display: 'flex', flexDirection: 'column' }}>
      {group.fold ? (
        <FoldHeading model={model} menu={menu} groupKey={key} fold={group.fold} group={group} />
      ) : (
        <PlainGroupHeading model={model} menu={menu} group={group} />
      )}
      <div className="ui-rail-list" style={{ display: 'flex', flexDirection: 'column' }}>
        {partitioned.loose.map(row => (
          <ListedRow key={row.id} model={model} menu={menu} item={row} look={look} />
        ))}
      </div>
      {partitioned.folders.length > 0 ? (
        <div className="ui-rail-list" style={{ display: 'flex', flexDirection: 'column' }}>
          {partitioned.folders.map(folder => (
            <FolderView key={folder.key} model={model} menu={menu} folder={folder} look={look} />
          ))}
        </div>
      ) : null}
      {shown && !group.rows.length && group.empty ? (
        <p style={{ padding: '4px 8px', fontSize: 12, color: tokens.colorMuted, margin: 0 }}>{group.empty}</p>
      ) : null}
      {group.fold && group.action && shown ? <FoldActionRow model={model} menu={menu} group={group} /> : null}
    </div>
  )
})

const Section = memo(function Section({ section, ...props }: ListProps & { section: ShellSection }) {
  const [groups, setGroups] = useState<ShellGroup[]>([])
  useLayoutEffect(() => effect(() => setGroups(section.groups())), [section])
  return groups.map(group => <GroupView key={group.id} groupKey={section.id + '/' + group.id} group={group} {...props} />)
})

export function GroupList({ model, menu, look }: ListProps) {
  const sections = useSignal(model.sections.items)
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {sections.map(section => (
        <Section key={section.id} model={model} menu={menu} section={section} look={look} />
      ))}
    </div>
  )
}
