import { reactView } from '@sand/web-client/web/contract'
import { drawChip, openContext } from '@sand/context/contract'
import { deferredExtensions } from '@sand/web/contract'
import { models } from '@sand/web-client/contract'
import type { MediaImage, RendererRegistry, ToolViews, TranscriptParts } from './contract'
import type { TranscriptContext } from './context'
import { fileOpener, replyFiles } from './files'
import type { Images } from './image'
import type { Flash } from './integrations/flash'
import { quoteJump } from './integrations/quote-jump'
import { liveItems } from './items/items'
import { field, resultText } from './items/results'
import { settledItems, userItems, type DescribeSettings } from './items/settled'
import { openStates } from './open'
import { itemRows } from './rows'
import type { RowContext } from './rows/row'
import { userMessage } from './rows/user'
import { errorBody, outputText, truncatedNote } from './tools/notes'
import { toolSteps } from './tools/steps'

const DEFERRED_ENTRIES: Record<string, string> = {
  'html-render': 'chat',
  'theme-trial': 'workspace',
  'dev-server-link': 'panel',
}

export const createParts = (ctx: TranscriptContext, registry: RendererRegistry, images: Images, flash: Flash): TranscriptParts => {
  const custom = (type: string) => Boolean(registry.entryRenderer(type))
  const loadEntry = (type: string) => {
    const group = DEFERRED_ENTRIES[type]
    if (group) void ctx.get(deferredExtensions)?.load(group)
  }
  const describe: DescribeSettings = settings => ctx.get(models)?.summary(settings)
  const chip = drawChip(ctx)
  const open = openContext(ctx)
  return {
    version: registry.version,
    settled: (source, path) => settledItems(source, path, custom, describe, loadEntry),
    items: liveItems,
    prompt: (entry, parts) => userItems(entry, parts, true, custom),
    rows(surface) {
      const { kit, markdown } = ctx
      const context: RowContext = {
        ...surface,
        kit,
        registry,
        markdown,
        chip,
        open,
        media: images.image,
        video: images.video,
        prose: { image: images.replyImage(surface.conversation), files: replyFiles(ctx, surface.conversation) },
        fileOpener: fileOpener(ctx, surface.conversation),
      }
      return {
        item: item => itemRows(item, context),
        user: (item, actions, note) => userMessage(item, context, actions, note),
      }
    },
    openStates,
    quoteJump: quoteJump(flash),
  }
}

export const createToolViews = (ctx: TranscriptContext, registry: RendererRegistry, image: MediaImage): ToolViews => ({
  field,
  resultText,
  errorBody: tool => reactView(errorBody(tool)),
  outputText: (text, error) => reactView(outputText(text, error)),
  truncatedNote: (count, position) => reactView(truncatedNote(ctx.kit, count, position)),
  image,
  steps: (tools, thread) => reactView(toolSteps(ctx, registry)(tools, thread)),
})
