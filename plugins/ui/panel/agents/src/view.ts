import { botColors, freshColor, type AgentChildSummary, type BotColor } from '@sand/agents/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import type { Shell } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import { derive, div, dynamicChild, show, sig, span, type Sig } from '@vaakx-dev/vrui'
import { childBadgeOf, childFaceState, descendantRowsOf, groupChildren, isAgentActive, statusBadgeOf, type DescendantRow } from './model'
import type { AgentsStore } from './store'

interface PanelParts {
  kit: Kit
  shell: Shell
  store: AgentsStore
  toasts: Toasts
  parentId: string
  canCreate: boolean
}

const createForm = (
  parts: PanelParts,
  existing: () => AgentChildSummary[],
  onDone: () => void,
) => {
  const { kit, store, toasts, parentId } = parts
  const name = sig('')
  const color = sig<BotColor>(freshColor(existing()))
  const busy = sig(false)

  const submit = async () => {
    const trimmed = name.get().trim()
    if (!trimmed || busy.get()) return
    busy.set(true)
    try {
      const created = await toasts.attempt(`Couldn’t add “${trimmed}”`, () =>
        store.create(parentId, { name: trimmed, color: color.get() }),
      )
      if (created) onDone()
    } finally {
      busy.set(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onDone()
      return
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submit()
    }
  }

  return div(
    { class: 'mb-3' },
    div(
      {
        'data-part': 'agent-add-form',
        class: 'ui-panel flex flex-col gap-2 p-3',
        onKeyDown,
      },
      kit.textInput({
        bindValue: name,
        maxLength: 60,
        placeholder: 'Internal agent name',
        'aria-label': 'Internal agent name',
        'data-input': 'new-agent-name',
      }),
      div(
        { class: 'flex flex-wrap gap-1' },
        ...botColors.map(choice =>
          kit.chipButton(
            {
              active: () => color.get() === choice,
              onClick: () => color.set(choice),
            },
            choice,
          ),
        ),
      ),
      div(
        { class: 'flex items-center justify-end gap-1.5' },
        kit.quietButton({ size: 'sm', onClick: onDone }, 'Cancel'),
        kit.primaryAction(
          {
            size: 'sm',
            disabled: () => busy.get() || !name.get().trim(),
            'data-action': 'create-agent',
            onClick: () => void submit(),
          },
          'Add',
        ),
      ),
    ),
  )
}

const DEPTH_PAD: Record<number, string> = {
  1: 'pl-2',
  2: 'pl-5',
  3: 'pl-8',
}

const agentRowButton = (kit: Kit, { class: extra, ...props }: Parameters<Kit['rowButton']>[0], ...children: Parameters<Kit['rowButton']> extends [unknown, ...infer R] ? R : never) =>
  kit.rowButton({ ...props, class: ['ui-row min-w-0 items-center gap-2 px-2 py-1.5 hover:bg-neutral-800', extra] }, ...children)

const descendantRow = ({ kit, shell }: PanelParts, { item, depth }: DescendantRow) => {
  const badge = statusBadgeOf(item.waiting ? 'waiting' : item.status, false)
  return div(
    { class: ['ml-4 border-l border-neutral-800', DEPTH_PAD[depth] ?? 'pl-2'] },
    agentRowButton(
      kit,
      {
        'data-agent-id': item.id,
        'data-descendant-of': item.parent,
        class: 'w-full',
        onClick: () => shell.open({ kind: threadRouteKind, id: item.id }),
      },
      span({ class: 'inline-flex shrink-0 text-neutral-500' }, kit.icon('bot', 'xs')),
      span({ class: 'min-w-0 flex-1 truncate text-xs text-neutral-200' }, item.name),
      kit.badge(badge.tone, badge.label),
    ),
  )
}

const agentRow = (parts: PanelParts, child: AgentChildSummary) => {
  const { kit, shell, store, toasts, parentId } = parts
  const badge = childBadgeOf(child)
  const active = isAgentActive(child)
  const descendants = descendantRowsOf(child.id, child.activeDescendantList)
  const actions = kit.contextMenu()
  const open = () => shell.open({ kind: threadRouteKind, id: child.id })

  const menu = (): MenuSpec => ({
    title: child.name,
    actions: [
      ...(active
        ? [
            {
              id: 'stop',
              group: 'run',
              label: 'Stop',
              icon: 'stop',
              danger: true,
              run: () => void toasts.attempt(`Couldn’t stop “${child.name}”`, () => store.stop(parentId, child.id)),
            },
          ]
        : []),
      { id: 'copy-id', group: 'copy', label: 'Copy ID', icon: 'copy', run: () => kit.copyText(child.id) },
      {
        id: 'delete',
        group: 'danger',
        label: 'Delete',
        icon: 'trash',
        danger: true,
        confirm: `Delete “${child.name}”?`,
        run: () => void toasts.attempt(`Couldn’t delete “${child.name}”`, () => store.remove(parentId, child.id)),
      },
    ],
  })

  const row = div(
    { class: 'flex min-w-0 flex-nowrap items-center gap-1' },
    agentRowButton(
      kit,
      {
        'data-agent-id': child.id,
        class: 'flex-1',
        ...actions.target(menu, open),
      },
      child.role === 'internal'
        ? kit.botFace(child.id, child.color, 26, { state: childFaceState(child) })
        : span({ class: 'inline-flex shrink-0 text-neutral-500' }, kit.icon('bot', 'sm')),
      div(
        { class: 'min-w-0 flex-1' },
        div({ class: 'truncate text-sm text-neutral-100' }, child.name),
        child.last?.text
          ? div({ class: 'truncate text-xs text-neutral-500' }, child.last.text)
          : null,
      ),
      active ? kit.badge(badge.tone, badge.label) : kit.metaLine(span({ class: 'ui-metric' }, kit.age(child.finishedAt ?? child.updated))),
    ),
    actions.button(menu, { size: 'sm' }),
    actions.view(),
  )

  if (!descendants.length) return row
  return div(
    { class: 'flex min-w-0 flex-col gap-px' },
    row,
    ...descendants.map(entry => descendantRow(parts, entry)),
  )
}

const toolbar = (
  kit: Kit,
  query: Sig<string>,
  adding: Sig<boolean>,
  canCreate: boolean,
) =>
  div(
    {
      'data-part': 'agents-toolbar',
      class: [
        kit.layer.sticky,
        'sticky top-0 flex items-center gap-2 border-b border-neutral-800 bg-neutral-950 p-3',
      ],
    },
    kit.searchField({
      bindValue: query,
      placeholder: 'Filter agents',
      'aria-label': 'Filter agents',
      'data-input': 'filter-agents',
    }),
    canCreate
      ? kit.iconButton(
          {
            title: 'Add internal agent',
            'aria-label': 'Add internal agent',
            'data-action': 'open-add-agent',
            onClick: () => adding.set(true),
          },
          kit.icon('plus', 'md'),
        )
      : null,
  )

const groupSection = (
  parts: PanelParts,
  key: 'internal' | 'running' | 'recent',
  title: string,
  items: AgentChildSummary[],
) => {
  if (!items.length) return null
  return div(
    { 'data-agents-section': key, class: 'flex min-w-0 flex-col' },
    div(
      { class: 'flex min-w-0 items-center justify-between gap-2 px-2 pt-3 pb-2' },
      span({ class: 'ui-section-head text-neutral-400' }, title),
      span({ class: 'ui-section-meta ui-metric text-neutral-500' }, String(items.length)),
    ),
    div(
      { class: 'flex min-w-0 flex-col gap-1' },
      ...items.map(child => agentRow(parts, child)),
    ),
  )
}

const agentsPanel = (parts: PanelParts) => {
  const { kit, store, parentId, canCreate } = parts
  const query = sig('')
  const adding = sig(false)

  const listed = () => store.children(parentId)
  const state = derive(() => ({
    loaded: listed() !== undefined,
    children: listed() ?? [],
    query: query.get(),
  }))

  return div(
    { 'data-part': 'agents-list', class: 'flex min-w-0 flex-col' },
    toolbar(kit, query, adding, canCreate),
    div(
      { class: 'flex min-w-0 flex-col px-3 py-2' },
      show(
        () => adding.get(),
        () => createForm(parts, () => listed() ?? [], () => adding.set(false)),
      ),
      dynamicChild(state, ({ loaded, children, query: search }) => {
        if (!loaded) return kit.loadingState()
        const groups = groupChildren(children, search)
        if (!groups.internal.length && !groups.sub.length) {
          if (search.trim()) return kit.emptyState({ text: 'No matching agents.' })
          if (adding.get()) return null
          return kit.emptyState({
            text: canCreate ? 'No internal or sub-agents yet.' : 'No subagents yet.',
            ...(canCreate && {
              action: { label: 'Add internal agent', run: () => adding.set(true) },
            }),
          })
        }
        const running = groups.sub.filter(isAgentActive)
        const recent = groups.sub.filter(child => !isAgentActive(child))
        return div(
          { class: 'flex min-w-0 flex-col gap-3' },
          groupSection(parts, 'internal', 'Internal', groups.internal),
          groupSection(parts, 'running', 'Running', running),
          groupSection(parts, 'recent', 'Recent', recent),
        )
      }),
    ),
  )
}

export { agentsPanel, type PanelParts }
