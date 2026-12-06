import { transcript as transcriptService, type ToolRenderer, type ToolView, type ToolViews } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import type { HtmlRenderEntry } from '../contract'
import { inject } from './context'
import { htmlFrame } from './frame'
import { frameHeights } from './heights'
import { previewView } from './preview'

type HtmlAction = 'render' | 'preview'

function actionOf(views: ToolViews, tool: ToolView): HtmlAction {
  const action = views.field(tool.call.input, 'action')
  if (action === 'preview' || action === 'render') return action
  return views.field(tool.call.input, 'path') ? 'preview' : 'render'
}

function renderView({ errorBody, field }: ToolViews): ToolRenderer {
  return {
    icon: 'chart',
    verb: 'Rendered',
    activeVerb: 'Rendering',
    label: tool => field(tool.call.input, 'title'),
    copy: tool => field(tool.call.input, 'title'),
    body: tool => (tool.result?.isError ? errorBody(tool) : undefined),
  }
}

function htmlView(kit: Kit, views: ToolViews): ToolRenderer {
  const render = renderView(views)
  const preview = previewView(kit, views)
  const viewFor = (tool: ToolView) => (actionOf(views, tool) === 'preview' ? preview : render)
  return {
    icon: 'chart',
    verb: 'HTML',
    activeVerb: 'HTML',
    label(tool) {
      const action = actionOf(views, tool)
      const detail = viewFor(tool).label?.(tool) ?? ''
      return [action, detail].filter(Boolean).join(' ')
    },
    meta: tool => viewFor(tool).meta?.(tool) ?? '',
    badge: tool => viewFor(tool).badge?.(tool),
    copy: tool => viewFor(tool).copy?.(tool) ?? '',
    body: tool => viewFor(tool).body?.(tool),
  }
}

export default definePlugin({
  name: 'html-view',
  description: 'Shows the pages the agent previews and renders inline in the chat, in a sandboxed frame in the app theme',
  inject,
  apply(ctx) {
    const heights = frameHeights()
    ctx.watch(
      transcriptService,
      transcript =>
        transcript &&
        joinDisposers(
          transcript.tool('html', htmlView(ctx.kit, ctx.toolViews)),
          transcript.entry('html-render', (entry, thread) => htmlFrame(ctx, heights, thread, entry.data as HtmlRenderEntry)),
        ),
    )
  },
})
