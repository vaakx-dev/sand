import { onIntent } from '@sand/reactive'
import type { ContextMenu, HeadingAction } from '@sand/ui-kit/contract'
import { button, derive, div, dynamicChild, list, p, show, span, type Sig } from '@vaakx-dev/vrui'
import type { Fold, GroupAction, MenuAction, NavItem, ShellGroup, ShellRow } from './contract'
import type { Model } from './model'

export interface ListedGroup {
  key: string
  group: ShellGroup
}

export interface RowLook {
  phone: boolean
}

const activate = (model: Model, item: NavItem) => (item.to ? model.open(item.to) : item.run())

const prefetch = (model: Model, item: NavItem) => (item.to ? model.prefetch(item.to) : item.prefetch?.())

const navActions = (model: Model, item: Sig<NavItem>) => ({
  onClick: () => activate(model, item.get()),
  onPointerDown: () => prefetch(model, item.get()),
  ...onIntent(() => prefetch(model, item.get())),
})

export const groupsOf = (model: Model) =>
  derive(() => model.sections.items.get().flatMap(section => section.groups().map(group => ({ key: `${section.id}/${group.id}`, group }))))

interface Menued {
  label: string
  menu?(): MenuAction[]
}

const itemMenu = (menu: ContextMenu, item: () => Menued, open: () => void) =>
  menu.target(() => {
    const actions = item().menu?.()
    return actions?.length ? { title: item().label, actions } : undefined
  }, open)

const navCurrent = (model: Model, item: Sig<NavItem>) => () => {
  const { to, current } = item.get()
  if (current) return current()
  return Boolean(to && model.isCurrent(to))
}

export const brand = (model: Model, phone: boolean) =>
  div({ class: ['flex items-center gap-2 px-2 font-semibold tracking-tight text-neutral-100', phone ? 'text-lg' : 'h-10 text-base'] }, model.kit.appIcon(18), span({}, 'sand'))

const plainNav = (model: Model, item: Sig<NavItem>, phone: boolean) => {
  const { navButton, shortcutHint } = model.kit
  const current = navCurrent(model, item)
  const dot = () => item.get().dot?.() ?? false
  return navButton(
    {
      active: current,
      'aria-current': () => (current() ? 'page' : 'false'),
      size: phone ? 'lg' : 'md',
      class: 'ui-row group w-full shrink-0',
      ...navActions(model, item),
    },
    span({ class: 'inline-flex shrink-0 text-neutral-500 group-hover:text-neutral-100 group-aria-current:text-neutral-100' }, model.kit.withDot(model.kit.icon(item.get().icon), dot)),
    span({ class: 'min-w-0 flex-1 truncate text-left' }, () => item.get().label),
    dynamicChild(
      () => (phone ? undefined : item.get().keys),
      keys => (keys ? shortcutHint(keys) : null),
    ),
  )
}

const quietNav = (model: Model, item: Sig<NavItem>, phone: boolean) => {
  const { icon, navButton } = model.kit
  const current = navCurrent(model, item)
  return navButton(
    {
      active: current,
      'aria-current': () => (current() ? 'page' : 'false'),
      size: phone ? 'lg' : 'md',
      class: 'ui-row group w-full shrink-0',
      ...navActions(model, item),
    },
    span({ class: 'inline-flex shrink-0 text-neutral-400 group-hover:text-neutral-200 group-aria-current:text-neutral-100' }, icon(item.get().icon)),
    span({ class: 'min-w-0 flex-1 truncate text-left text-sm font-normal text-neutral-200 group-hover:text-neutral-100 group-aria-current:text-neutral-100' }, () => item.get().label),
  )
}

const fieldNav = (model: Model, item: Sig<NavItem>, phone: boolean) => {
  const { icon, navButton, shortcutHint } = model.kit
  const current = navCurrent(model, item)
  return navButton(
    {
      active: current,
      'aria-current': () => (current() ? 'page' : 'false'),
      'data-search': 'true',
      size: phone ? 'lg' : 'md',
      class: 'ui-input group w-full shrink-0 text-neutral-500 hover:text-neutral-200',
      ...navActions(model, item),
    },
    span({ class: 'inline-flex shrink-0' }, icon(item.get().icon)),
    span({ class: 'min-w-0 flex-1 truncate text-left font-normal' }, () => item.get().label),
    dynamicChild(
      () => (phone ? undefined : item.get().keys),
      keys => (keys ? shortcutHint(keys) : null),
    ),
  )
}

const alertButton = (model: Model, item: Sig<NavItem>, phone: boolean) => {
  const { navButton, shortcutHint } = model.kit
  const current = navCurrent(model, item)
  const summary = () => item.get().summary?.() ?? `${item.get().count?.() ?? 0} ${item.get().label}`
  return navButton(
    {
      active: current,
      'aria-current': () => (current() ? 'page' : 'false'),
      size: phone ? 'lg' : 'md',
      class: 'ui-row group w-full shrink-0 bg-neutral-800 hover:bg-neutral-700',
      ...navActions(model, item),
    },
    span({ class: 'inline-flex shrink-0 text-warning-400' }, span({ class: 'ui-status-dot bg-current' })),
    span({ class: 'shrink-0 font-semibold whitespace-nowrap text-neutral-100' }, summary),
    dynamicChild(
      () => item.get().detail?.(),
      detail => (detail ? span({ class: 'min-w-0 flex-1 truncate text-left font-normal text-neutral-400' }, () => `· ${item.get().detail?.() ?? ''}`) : null),
    ),
    dynamicChild(
      () => (phone ? undefined : item.get().keys),
      keys => (keys ? shortcutHint(keys) : null),
    ),
  )
}

const alertNav = (model: Model, item: Sig<NavItem>, phone: boolean) =>
  dynamicChild(
    () => (item.get().count?.() ?? 0) > 0,
    some => (some ? alertButton(model, item, phone) : fieldNav(model, item, phone)),
  )

export const navRow = (model: Model, item: Sig<NavItem>, phone: boolean) => {
  const look = item.get().look ?? 'row'
  if (look === 'field') return fieldNav(model, item, phone)
  if (look === 'alert') return alertNav(model, item, phone)
  return plainNav(model, item, phone)
}

const footButton = (model: Model, item: Sig<NavItem>, phone: boolean) => {
  const { icon, iconButton, withDot } = model.kit
  const current = navCurrent(model, item)
  const { label } = item.get()
  return iconButton(
    {
      title: label,
      'aria-label': label,
      active: current,
      'aria-current': () => (current() ? 'page' : 'false'),
      class: phone && 'h-12 w-12',
      ...navActions(model, item),
    },
    withDot(icon(item.get().icon, phone ? 20 : 16), () => item.get().dot?.() ?? false),
  )
}

const navsAt = (model: Model, place: NavItem['place']) => derive(() => model.navs.items.get().filter(item => (item.place ?? 'top') === place))

export const navList = (model: Model, phone: boolean) =>
  list(
    navsAt(model, 'top'),
    item => item.id,
    item => navRow(model, item, phone),
    div({ class: 'flex flex-col gap-1' }),
  )

export const quietNavList = (model: Model, phone: boolean) =>
  list(
    navsAt(model, 'nav'),
    item => item.id,
    item => quietNav(model, item, phone),
    div({ class: 'flex flex-col gap-1' }),
  )

export const footRow = (model: Model, phone: boolean) =>
  div(
    { class: 'mt-1 flex shrink-0 items-center gap-1 border-t border-neutral-800 pt-1.5' },
    list(
      navsAt(model, 'foot'),
      item => item.id,
      item => footButton(model, item, phone),
      div({ class: 'flex items-center gap-1' }),
    ),
    list(
      navsAt(model, 'foot-end'),
      item => item.id,
      item => footButton(model, item, phone),
      div({ class: 'ml-auto flex items-center gap-1' }),
    ),
  )

const offscreenRow = { contentVisibility: 'auto', containIntrinsicBlockSize: 'auto 44px' }

const rowView = (model: Model, menu: ContextMenu, row: () => ShellRow, look: RowLook) => {
  const { workRow, rowBody } = model.kit
  const current = () => model.isCurrent(row().to)
  const target = itemMenu(menu, row, () => model.open(row().to))
  return workRow(
    {
      current,
      large: look.phone,
      ...target,
      onPointerDown: event => {
        model.prefetch(row().to)
        target.onPointerDown?.(event)
      },
    },
    rowBody(row, { large: look.phone }),
  )
}

const listedRow = (model: Model, menu: ContextMenu, row: () => ShellRow, look: RowLook) =>
  look.phone ? rowView(model, menu, row, look) : div({ style: offscreenRow }, rowView(model, menu, row, look))

export const singleRow = (model: Model, row: () => ShellRow) => {
  const menu = model.kit.contextMenu()
  return div({ class: 'contents' }, dynamicChild(model.phone, phone => rowView(model, menu, row, { phone })), menu.view())
}

const workingCount = (rows: ShellRow[]) => rows.filter(row => row.status === 'running').length

interface RowFolder {
  key: string
  name: string
  rows: ShellRow[]
}

interface PartitionedRows {
  loose: ShellRow[]
  folders: RowFolder[]
}

const partitionRows = (groupKey: string, rows: ShellRow[]): PartitionedRows => {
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

const foldMark = (model: Model, group: () => ShellGroup, open: () => boolean) =>
  dynamicChild(
    () => group().icon?.(open()),
    name => (name ? span({ class: 'inline-flex shrink-0 text-neutral-600 group-hover:text-neutral-200' }, model.kit.icon(name, 'sm')) : null),
  )

const workingBadge = (model: Model, rows: () => ShellRow[], open: () => boolean) =>
  dynamicChild(
    () => (open() ? 0 : workingCount(rows())),
    count => (count ? model.kit.badge('run', span({ class: 'ui-status-dot bg-current' }), span({ class: 'ui-metric' }, `${count} working`)) : null),
  )

const foldHeading = (model: Model, menu: ContextMenu, key: string, fold: Fold, group: () => ShellGroup) => {
  const open = () => model.foldOpen(key, fold)
  return button(
    {
      type: 'button',
      class: 'ui-section-head group flex w-full min-w-0 items-center gap-2 px-2 pt-3 pb-1 text-left text-neutral-400 touch:min-h-12',
      'aria-expanded': () => String(open()),
      ...itemMenu(menu, group, () => model.toggleFold(key)),
    },
    foldMark(model, group, open),
    span({ class: 'min-w-0 truncate group-hover:text-neutral-200' }, () => group().label),
    span({ class: 'ui-section-meta ui-metric text-neutral-500' }, () => String(group().rows.length)),
    workingBadge(model, () => group().rows, open),
    span({ class: 'ml-auto inline-flex text-neutral-600 group-hover:text-neutral-200' }, dynamicChild(open, shown => model.kit.icon(shown ? 'down' : 'right', 'sm'))),
  )
}

const folderView = (model: Model, menu: ContextMenu, folder: Sig<RowFolder>, look: RowLook) => {
  const key = folder.get().key
  const open = () => model.folderOpen(key)
  return div(
    { class: 'flex flex-col' },
    button(
      {
        type: 'button',
        'data-folder': () => folder.get().name,
        'aria-expanded': () => String(open()),
        class: ['ui-row group flex w-full min-w-0 items-center gap-2 px-2 text-left text-xs font-medium text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 touch:min-h-12', look.phone ? 'py-2' : 'py-1.5'],
        onClick: () => model.toggleFolder(key),
      },
      span({ class: 'inline-flex shrink-0 text-neutral-500 group-hover:text-neutral-200' }, dynamicChild(open, shown => model.kit.icon(shown ? 'folder-open' : 'folder', 'sm'))),
      span({ class: 'min-w-0 truncate' }, () => folder.get().name),
      span({ class: 'ui-metric text-neutral-500' }, () => String(folder.get().rows.length)),
      workingBadge(model, () => folder.get().rows, open),
      span({ class: 'ml-auto inline-flex text-neutral-600 group-hover:text-neutral-200' }, dynamicChild(open, shown => model.kit.icon(shown ? 'down' : 'right', 'sm'))),
    ),
    show(open, () =>
      list(
        derive(() => folder.get().rows),
        row => row.id,
        row => listedRow(model, menu, () => row.get(), look),
        div({ class: 'flex flex-col gap-1 pl-3' }),
      ),
    ),
  )
}

const headingAction = (menu: ContextMenu, title: () => string, action: GroupAction): HeadingAction => ({
  icon: action.icon,
  label: action.label,
  onClick: event => ('menu' in action ? menu.openBelow(event, () => ({ title: title(), actions: action.menu() })) : action.run()),
})

const foldAction = (model: Model, action: HeadingAction) =>
  model.kit.navButton(
    { class: 'ui-row group w-full shrink-0', onClick: action.onClick },
    span({ class: 'inline-flex shrink-0 text-neutral-500 group-hover:text-neutral-100' }, model.kit.icon(action.icon)),
    span({ class: 'min-w-0 flex-1 truncate text-left text-neutral-500 group-hover:text-neutral-100' }, action.label),
  )

const groupView = (model: Model, menu: ContextMenu, listed: Sig<ListedGroup>, look: RowLook) => {
  const { key, group } = listed.get()
  const { fold } = group
  const action = group.action && headingAction(menu, () => listed.get().group.label, group.action)
  const shown = () => !fold || model.foldOpen(key, fold)
  const partitioned = derive(() => (shown() ? partitionRows(key, listed.get().group.rows) : { loose: [], folders: [] }))
  return div(
    { class: ['flex flex-col', !fold && 'mt-2 first:mt-0'] },
    fold ? foldHeading(model, menu, key, fold, () => listed.get().group) : model.kit.groupHeading(() => listed.get().group.label, action),
    list(
      derive(() => partitioned.get().loose),
      row => row.id,
      row => listedRow(model, menu, () => row.get(), look),
      div({ class: 'flex flex-col gap-1' }),
    ),
    show(
      () => partitioned.get().folders.length > 0,
      () =>
        list(
          derive(() => partitioned.get().folders),
          folder => folder.key,
          folder => folderView(model, menu, folder, look),
          div({ class: 'flex flex-col gap-1' }),
        ),
    ),
    show(
      () => shown() && !listed.get().group.rows.length && Boolean(listed.get().group.empty),
      () => p({ class: 'px-2 py-1 text-xs text-neutral-500' }, () => listed.get().group.empty),
    ),
    fold && action ? show(shown, () => foldAction(model, action)) : null,
  )
}

export const groupList = (model: Model, menu: ContextMenu, look: RowLook) =>
  list(groupsOf(model), listed => listed.key, listed => groupView(model, menu, listed, look), div({ class: 'flex flex-col' }))
