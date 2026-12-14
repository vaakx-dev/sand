import type { ToolBadge, ToolRenderer, ToolView, ToolViews } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { oneLine, tildeHome } from '@sand/util'
import { slot } from '@sand/web-client/web/contract'
import type { ChildState, ChildWatch } from './children'

type AgentAction = 'list' | 'search' | 'get' | 'create' | 'send' | 'update' | 'stop' | 'delete' | 'wait'

interface ChildActions {
  open(thread: string): void
  stop(thread: string): void
}

const DETAIL_FIELDS: Record<string, string> = {
  role: 'Role',
  agent: 'Agent',
  does: 'Mode',
  model: 'Model',
  effort: 'Effort',
  speed: 'Speed',
  computer: 'Computer',
  project: 'Project',
  folder: 'Folder',
  cwd: 'Folder',
  pc: 'PC',
  branch: 'Branch',
}

const TRACKED_ACTIONS = new Set<AgentAction>(['create', 'send', 'wait', 'stop'])
const ACTIONS = new Set<string>(['list', 'search', 'get', 'create', 'send', 'update', 'stop', 'delete', 'wait'])

function firstSentence(text: string): string {
  return oneLine(/^[^\n]*?[.!?](?=\s|$)/.exec(text.trim())?.[0] ?? text, 80)
}

function actionOf(views: ToolViews, tool: ToolView): AgentAction {
  const fromName = tool.call.name.replace(/^mcp_/, '').replace(/^agent_/, '')
  if (fromName !== tool.call.name.replace(/^mcp_/, '') && ACTIONS.has(fromName)) return fromName as AgentAction
  const raw = views.field(tool.call.input, 'action')
  return ACTIONS.has(raw) ? (raw as AgentAction) : 'create'
}

function targetIdOf(views: ToolViews, tool: ToolView): string {
  return views.field(tool.call.input, 'agentId') || views.field(tool.call.input, 'thread') || views.field(tool.call.input, 'id')
}

function messageOf(views: ToolViews, tool: ToolView): string {
  return views.field(tool.call.input, 'prompt') || views.field(tool.call.input, 'task') || views.field(tool.call.input, 'message')
}

function detailRows(views: ToolViews, tool: ToolView): React.ReactElement[] {
  const seen = new Set<string>()
  return Object.entries(DETAIL_FIELDS).flatMap(([key, label]) => {
    const value = tildeHome(views.field(tool.call.input, key))
    if (!value || seen.has(label)) return []
    seen.add(label)
    return [<dt className="text-neutral-500">{slot(label)}</dt>, <dd className="wrap-anywhere text-neutral-100">{slot(value)}</dd>]
  })
}

function targetLabel(target: ChildState | undefined, targetId: string): string {
  return target?.name || targetId
}

function labelFor(views: ToolViews, tool: ToolView, action: AgentAction, target: ChildState | undefined): string {
  const targetId = targetIdOf(views, tool)
  const name = targetLabel(target, targetId)
  const text = messageOf(views, tool)
  switch (action) {
    case 'create': {
      const title = views.field(tool.call.input, 'label') || views.field(tool.call.input, 'name') || views.field(tool.call.input, 'title')
      return title || firstSentence(text)
    }
    case 'list':
    case 'search': {
      const scope =
        views.field(tool.call.input, 'query') ||
        views.field(tool.call.input, 'role') ||
        views.field(tool.call.input, 'project') ||
        tildeHome(views.field(tool.call.input, 'cwd'))
      return [action, scope].filter(Boolean).join(' ')
    }
    case 'get':
      return ['get', name].filter(Boolean).join(' ')
    case 'send': {
      const head = ['send', name].filter(Boolean).join(' ')
      const summary = firstSentence(text)
      return summary ? `${head}: ${summary}` : head
    }
    case 'update':
      return ['update', name].filter(Boolean).join(' ')
    case 'stop':
      return ['stop', name].filter(Boolean).join(' ')
    case 'delete':
      return ['delete', name].filter(Boolean).join(' ')
    case 'wait':
      return ['wait', name].filter(Boolean).join(' ')
  }
}

function detailBody(views: ToolViews, tool: ToolView): React.ReactElement | undefined {
  const text = messageOf(views, tool)
  const rows = detailRows(views, tool)
  if (!text && rows.length === 0) return undefined
  return (
    <div className="text-sm">
      {slot(text && <div className="whitespace-pre-wrap wrap-anywhere text-neutral-400">{slot(text)}</div>)}
      {slot(
        rows.length > 0 && (
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs" style={{ gridTemplateColumns: 'auto 1fr' }}>
            {slot(rows)}
          </dl>
        ),
      )}
    </div>
  )
}

function agentRenderer(kit: Kit, views: ToolViews, watch: ChildWatch, act: ChildActions): ToolRenderer {
  const targetOf = (tool: ToolView, action: AgentAction): ChildState | undefined => {
    if (action === 'create') return watch.byCall(tool.thread, tool.call.id)
    const id = targetIdOf(views, tool)
    return id ? watch.byId(tool.thread, id) : undefined
  }

  const plainMeta = (tool: ToolView, action: AgentAction) => {
    if (tool.status === 'running') return kit.statusLabel('running')
    if (tool.call.malformed) return 'malformed input'
    if (action === 'create' && views.field(tool.call.input, 'worktree') === 'true') return 'worktree'
    return ''
  }

  const outcome = (child: ChildState): ToolBadge | undefined => {
    if (child.running) return undefined
    if (child.failed) return { text: kit.statusLabel('failed'), tone: 'danger' }
    return undefined
  }

  const plainBadge = (tool: ToolView): ToolBadge | undefined => (tool.status === 'failed' ? { text: kit.statusLabel('failed'), tone: 'danger' } : undefined)

  const open = (child: ChildState): MenuAction => ({
    id: 'open',
    label: 'Open agent',
    icon: 'right',
    group: 'open',
    tile: true,
    run: () => act.open(child.id),
  })

  const stop = (child: ChildState): MenuAction => ({
    id: 'stop',
    label: 'Stop',
    icon: 'stop',
    group: 'run',
    danger: true,
    tile: true,
    run: () => act.stop(child.id),
  })

  return {
    icon: 'bot',
    verb: 'Agent',
    activeVerb: 'Agent',
    label(tool) {
      const action = actionOf(views, tool)
      return labelFor(views, tool, action, targetOf(tool, action))
    },
    meta(tool) {
      const action = actionOf(views, tool)
      const child = TRACKED_ACTIONS.has(action) ? targetOf(tool, action) : undefined
      if (!child) return plainMeta(tool, action)
      if (!child.running || tool.status === 'running') return action === 'create' && views.field(tool.call.input, 'worktree') === 'true' ? 'worktree' : ''
      return kit.statusLabel('running')
    },
    badge(tool) {
      const action = actionOf(views, tool)
      const child = TRACKED_ACTIONS.has(action) ? targetOf(tool, action) : undefined
      return child ? outcome(child) : plainBadge(tool)
    },
    copy(tool) {
      return messageOf(views, tool) || views.field(tool.call.input, 'label') || views.field(tool.call.input, 'title') || targetIdOf(views, tool)
    },
    body(tool) {
      if (tool.result?.isError) return views.errorBody(tool)
      const action = actionOf(views, tool)
      if (action === 'create' || action === 'send') return detailBody(views, tool)
      if (!tool.result) return undefined
      const output = views.resultText(tool.result)
      return output ? views.outputText(output, false) : undefined
    },
    actions(tool) {
      const action = actionOf(views, tool)
      if (action === 'delete') return []
      const child = targetOf(tool, action)
      return child ? [open(child), ...(child.running ? [stop(child)] : [])] : []
    },
  }
}

export { agentRenderer, type ChildActions }
