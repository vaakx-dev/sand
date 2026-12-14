import type { AgentChildSummary } from '@sand/agents/contract'
import { derive, useSignal } from '@sand/reactive'
import type { Toasts } from '@sand/toasts/contract'
import { ContextMenu, EmptyState, Icon, IconButton, Input, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Shell } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import { Bot, Copy, MoreHorizontal, Search, Square, Trash2 } from 'lucide'
import { useEffect, useMemo, useRef, useState } from 'react'
import { childBadgeOf, descendantRowsOf, groupChildren, isAgentActive, statusBadgeOf, type DescendantRow } from './model'
import type { AgentsStore } from './store'

export interface AgentsPanelParts {
  kit: Kit
  shell: Shell
  store: AgentsStore
  toasts: Toasts
  parentId: string
}

const DEPTH_PAD: Record<number, number> = { 1: 8, 2: 20, 3: 32 }

function formatAge(at: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function StatusPill({ tone, label }: { tone: string; label: string }) {
  const { tokens } = useSandTheme()
  const colors =
    tone === 'success'
      ? { bg: tokens.successBg, border: tokens.successBorder, fg: tokens.success }
      : tone === 'danger'
        ? { bg: tokens.dangerBg, border: tokens.dangerBorder, fg: tokens.danger }
        : tone === 'warning'
          ? { bg: tokens.warningBg, border: tokens.warningBorder, fg: tokens.warning }
          : tone === 'info'
            ? { bg: tokens.infoBg, border: tokens.infoBorder, fg: tokens.info }
            : { bg: tokens.backgroundHover, border: tokens.borderColor, fg: tokens.colorMuted }

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: 20,
        padding: '0 6px',
        borderRadius: 4,
        border: `1px solid ${colors.border}`,
        backgroundColor: colors.bg,
        color: colors.fg,
        fontSize: 11,
        fontWeight: 500,
        flexShrink: 0,
      }}
    >
      {label}
    </span>
  )
}

function DescendantItem({ parts, entry }: { parts: AgentsPanelParts; entry: DescendantRow }) {
  const { tokens } = useSandTheme()
  const { item, depth } = entry
  const badge = statusBadgeOf(item.waiting ? 'waiting' : item.status, false)

  return (
    <div style={{ marginLeft: 16, borderLeft: `1px solid ${tokens.borderColor}`, paddingLeft: DEPTH_PAD[depth] ?? 8 }}>
      <button
        type="button"
        data-agent-id={item.id}
        data-descendant-of={item.parent}
        onClick={() => parts.shell.open({ kind: threadRouteKind, id: item.id })}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          padding: '6px 8px',
          borderRadius: 6,
          border: 'none',
          background: 'transparent',
          color: tokens.color,
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: 'inherit',
        }}
      >
        <span style={{ display: 'inline-flex', color: tokens.colorMuted, flexShrink: 0 }}>
          <Icon node={Bot} size={12} />
        </span>
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>
          {item.name}
        </span>
        <StatusPill tone={badge.tone} label={badge.label} />
      </button>
    </div>
  )
}

function AgentItem({ parts, child }: { parts: AgentsPanelParts; child: AgentChildSummary }) {
  const { tokens } = useSandTheme()
  const { kit, shell, store, toasts, parentId } = parts
  const badge = childBadgeOf(child)
  const active = isAgentActive(child)
  const descendants = descendantRowsOf(child.id, child.activeDescendantList)

  const menuItems = [
    ...(active
      ? [
          {
            id: 'stop',
            label: 'Stop',
            icon: <Icon node={Square} size={14} />,
            danger: true,
            onSelect: () => void toasts.attempt(`Couldn’t stop “${child.name}”`, () => store.stop(parentId, child.id)),
          },
        ]
      : []),
    { id: 'copy-id', label: 'Copy ID', icon: <Icon node={Copy} size={14} />, onSelect: () => kit.copyText(child.id) },
    {
      id: 'delete',
      label: 'Delete',
      icon: <Icon node={Trash2} size={14} />,
      danger: true,
      onSelect: () => void toasts.attempt(`Couldn’t delete “${child.name}”`, () => store.remove(parentId, child.id)),
    },
  ]

  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 1 }}>
      <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', gap: 4 }}>
        <button
          type="button"
          data-agent-id={child.id}
          onClick={() => shell.open({ kind: threadRouteKind, id: child.id })}
          style={{
            display: 'flex',
            flex: 1,
            minWidth: 0,
            alignItems: 'center',
            gap: 8,
            padding: '6px 8px',
            borderRadius: 6,
            border: 'none',
            background: 'transparent',
            color: tokens.color,
            cursor: 'pointer',
            textAlign: 'left',
            fontFamily: 'inherit',
          }}
        >
          <span style={{ display: 'inline-flex', color: tokens.colorMuted, flexShrink: 0 }}>
            <Icon node={Bot} size={14} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, color: tokens.color }}>
              {child.name}
            </div>
            {child.last?.text ? (
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12, color: tokens.colorMuted }}>
                {child.last.text}
              </div>
            ) : null}
          </div>
          {active ? (
            <StatusPill tone={badge.tone} label={badge.label} />
          ) : (
            <span style={{ fontSize: 11, color: tokens.colorMuted, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
              {formatAge(child.finishedAt ?? child.updated)}
            </span>
          )}
        </button>
        <ContextMenu
          open={menuOpen}
          onOpenChange={setMenuOpen}
          items={menuItems}
          trigger={
            <IconButton
              size="sm"
              label={`Actions for ${child.name}`}
              icon={<Icon node={MoreHorizontal} size={14} />}
              onClick={() => setMenuOpen(o => !o)}
            />
          }
        />
      </div>
      {descendants.map(entry => (
        <DescendantItem key={entry.item.id} parts={parts} entry={entry} />
      ))}
    </div>
  )
}

export function AgentsTabView({ parts }: { parts: AgentsPanelParts }) {
  const { tokens } = useSandTheme()
  const [query, setQuery] = useState('')
  const listedRef = useRef(() => parts.store.children(parts.parentId))
  listedRef.current = () => parts.store.children(parts.parentId)
  const listedDerived = useMemo(() => derive(() => listedRef.current()), [])
  useEffect(() => () => listedDerived.dispose(), [listedDerived])
  const listed = useSignal(listedDerived)

  const sub = listed ? groupChildren(listed, query) : []
  const running = sub.filter(isAgentActive)
  const recent = sub.filter(child => !isAgentActive(child))

  return (
    <div data-part="agents-list" style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
      <div
        data-part="agents-toolbar"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          borderBottom: `1px solid ${tokens.borderColor}`,
          backgroundColor: tokens.background,
          padding: 12,
        }}
      >
        <Input
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Filter agents"
          aria-label="Filter agents"
          data-input="filter-agents"
          leading={<Icon node={Search} size={14} />}
          containerStyle={{ flex: 1 }}
        />
      </div>
      <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', padding: '8px 12px', gap: 12 }}>
        {listed === undefined ? (
          <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading…</div>
        ) : !sub.length ? (
          <EmptyState title={query.trim() ? 'No matching agents.' : 'No subagents yet.'} />
        ) : (
          <>
            {running.length > 0 ? (
              <div data-agents-section="running" style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 8px 8px' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: tokens.colorMuted }}>Running</span>
                  <span style={{ fontSize: 11, color: tokens.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>{running.length}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {running.map(child => (
                    <AgentItem key={child.id} parts={parts} child={child} />
                  ))}
                </div>
              </div>
            ) : null}
            {recent.length > 0 ? (
              <div data-agents-section="recent" style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 8px 8px' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: tokens.colorMuted }}>Recent</span>
                  <span style={{ fontSize: 11, color: tokens.colorSubtle, fontVariantNumeric: 'tabular-nums' }}>{recent.length}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {recent.map(child => (
                    <AgentItem key={child.id} parts={parts} child={child} />
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
