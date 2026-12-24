import type { ImageBlock } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Media } from '@sand/media/contract'
import type { Tool } from '@sand/tools/contract'
import { z } from 'zod'
import type { Artifact, HtmlPages, HtmlRenderEntry } from '../contract'
import { columnWidth, maxHeight, maxHtmlChars, maxTitleChars, minHeight } from '../page/limits'
import { consoleNote, sizeNote } from '../report'
import type { RenderStore } from '../store'
import { missingNote, readPage, type PageSource } from './page'
import type { RecentPages } from './recent'

const ACTIONS = ['preview', 'render'] as const

const ENTRY_TYPE = 'html-render'
const SHOWN_NOTE = "Shown to the reader above your reply. Don't describe the page; reply with only what it doesn't already say."

const input = z.object({
  action: z.enum(ACTIONS).describe('preview or render'),
  html: z.string().max(maxHtmlChars).optional().describe('Full HTML document'),
  path: z.string().optional().describe('Path to a .html file, image, video, or audio file'),
  width: z.number().int().min(240).max(1600).optional().describe(`CSS px for preview (default ${columnWidth})`),
  title: z.string().min(1).max(maxTitleChars).optional().describe('Name shown above the page, for render'),
  height: z.number().int().min(minHeight).max(maxHeight).optional().describe('Frame height in CSS px, for render'),
})

function screenshot(media: Media, png: string): ImageBlock {
  return {
    ...media.put(Buffer.from(png, 'base64'), 'image/png'),
    type: 'image',
    mediaType: 'image/png',
    name: 'preview.png',
  }
}

async function checkedOrPassed(pages: HtmlPages, recent: RecentPages, source: PageSource, height: number | undefined, session: string, cwd: string) {
  const page = await readPage(pages, source, cwd)
  if (page) return { page, height }
  const checked = recent.recall(session)
  if (!checked) throw new Error('There is no page to show. Pass the document as html or path, or preview one first and then render with only a title.')
  return { page: checked.page, height: height ?? checked.height }
}

function htmlTool(
  store: RenderStore,
  pages: HtmlPages,
  media: Media,
  recent: RecentPages,
  saved: (conversation: Conversation, artifact: Artifact) => void,
): Tool<typeof input> {
  return {
    name: 'html',
    group: 'html',
    description:
      'Preview an HTML page in a headless browser for a screenshot and height, or render it inline in the chat. Supports local images, video, and audio paths directly without base64 encoding.',
    input,
    needs: ['folder'],
    act: () => ({ effect: 'read' }),
    async run({ action, html, path, width = columnWidth, title, height }, { conversation, cwd }) {
      if (action === 'preview') {
        const page = await readPage(pages, { html, path }, cwd)
        if (!page) throw new Error('Pass the document as html, or the path to a .html file, image, video, or audio file as path.')
        const preview = await pages.preview(page.html, width)
        recent.remember(conversation.id, { page, height: preview.height })
        return [
          {
            type: 'text' as const,
            text: `${sizeNote(preview.height, width)} To show exactly this page, call html with action "render" and only a title.${missingNote(page.missing)}${consoleNote(preview.console)}`,
          },
          screenshot(media, preview.png),
        ]
      }
      if (!title) throw new Error('render requires title.')
      const { page, height: resolvedHeight } = await checkedOrPassed(pages, recent, { html, path }, height, conversation.id, cwd)
      const written = await store.write(page.html)
      conversation.append(ENTRY_TYPE, {
        id: written.id,
        title,
        ...(resolvedHeight && { height: resolvedHeight }),
        ...(page.mediaHashes?.length && { mediaHashes: page.mediaHashes }),
      } satisfies HtmlRenderEntry)
      saved(conversation, { title, path: written.path })
      return `${SHOWN_NOTE}${missingNote(page.missing)}`
    },
  }
}

export { htmlTool }
