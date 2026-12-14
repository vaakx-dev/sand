import { joinDisposers } from '@sand/util'
import type { TranscriptContext } from '../context'
import type { RendererRegistry, ToolViews } from '../contract'
import { globRenderer, grepRenderer } from './grep/render'
import { readRenderer } from './read/render'
import { shellRenderer } from './shell/render'

export const registerRenderers = ({ kit, markdown }: TranscriptContext, registry: RendererRegistry, views: ToolViews) =>
  joinDisposers(
    registry.tool('read', readRenderer(kit, views, markdown.highlight)),
    registry.tool('grep', grepRenderer(kit, views)),
    registry.tool('glob', globRenderer(kit, views)),
    registry.tool('shell', shellRenderer(kit, views)),
    registry.tool('powershell', shellRenderer(kit, views)),
  )
