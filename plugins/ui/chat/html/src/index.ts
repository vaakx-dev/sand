import { cli } from '@sand/config/contract'
import { media } from '@sand/media/contract'
import { promptSections } from '@sand/prompt/contract'
import { server as serverService } from '@sand/server/contract'
import { skills as skillsService } from '@sand/skills/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { artifactSaved, htmlPage, htmlPages, type HtmlPages } from './contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { hostRoute } from './page/host'
import { columnWidth, maxHeight, maxHtmlChars } from './page/limits'
import { load, prepare } from './page/load'
import { rewriteMediaUrls } from './page/media-url'
import { hostPath } from './page/protocol'
import { tokenTable } from './page/tokens'
import { capture } from './preview/capture'
import { visualReplies } from './prompt'
import { renderStore } from './store'
import { htmlTool } from './tool'
import { recentPages } from './tool/recent'

const skillDir = join(import.meta.dir, '..', 'skills', 'html-render')

export default definePlugin({
  name: 'html',
  description: 'html tool: the agent checks HTML pages in a headless browser and shows them inline in the chat, in the app theme',
  inject: { tools, cli, media },
  apply(ctx) {
    const store = renderStore(join(ctx.cli.home, 'renders'))
    const recent = recentPages()
    const pages: HtmlPages = {
      columnWidth,
      maxHeight,
      prepare: (html, base) => prepare(html, base, ctx.media),
      load: (path, cwd) => load(path, cwd, ctx.media),
      preview: (html, width) => capture(html, width, ctx.media),
    }
    const readPage = async (render: string) => {
      const html = await store.read(render)
      return rewriteMediaUrls(html, ({ path, hash, name }) => ctx.media.sign?.(hash, name) ?? path)
    }
    ctx.provide(htmlPages, pages)
    ctx.effect(() => ctx.media.inUse(() => store.mediaHashes()))
    ctx.effect(() => ctx.tools.group({ name: 'html', label: 'HTML pages', summary: 'check HTML pages (charts, tables, mockups) and show them in the chat', load: 'on-demand' }))
    ctx.effect(() => ctx.tools.register(htmlTool(store, pages, ctx.media, recent, (conversation, artifact) => ctx.emit(artifactSaved, conversation, artifact))))
    ctx.on(promptSections, sections => [...sections, visualReplies])
    ctx.watch(serverService, server =>
      server ? joinDisposers(server.handle(htmlPage, ({ render }) => readPage(render)), server.route(hostPath, hostRoute, { public: true })) : undefined,
    )
    ctx.watch(skillsService, skills => skills?.register(skillDir, { tokens: tokenTable(), column: String(columnWidth), limit: String(maxHtmlChars) }))
  },
})
