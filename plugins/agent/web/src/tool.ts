import type { Tool } from '@sand/tools/contract'
import { clip } from '@sand/util'
import { z } from 'zod'
import { download } from './fetch/download'
import { pageOf, pagePart, type Page } from './fetch/page'
import type { Hit } from './search/hit'
import { providers, search } from './search/providers'

const ACTIONS = ['search', 'fetch'] as const

const GROUP = 'web'
const DEFAULT_COUNT = 8
const SNIPPET_LENGTH = 200
const KEEP_MS = 15 * 60_000
const KEEP_COUNT = 20

const input = z.object({
  action: z.enum(ACTIONS).describe('search or fetch'),
  query: z.string().min(1).optional().describe('What to search for in a few specific words, for search'),
  count: z.number().int().min(1).max(10).optional().describe('How many results to return, up to 10 (default 8), for search'),
  url: z.string().optional().describe('http or https URL of the page, for fetch'),
  offset: z.number().int().min(0).optional().describe('Character offset for reading further into a long page (default 0), for fetch'),
})

function hitText({ title, url, snippet }: Hit, index: number) {
  return [`${index + 1}. ${title || url}`, `   ${url}`, snippet && `   ${clip(snippet, SNIPPET_LENGTH)}`].filter(Boolean).join('\n')
}

function recentPages() {
  const pages = new Map<string, { page: Page; at: number }>()
  return async (url: string, signal: AbortSignal) => {
    const kept = pages.get(url)
    if (kept && Date.now() - kept.at < KEEP_MS) return kept.page
    const page = pageOf(await download(url, signal))
    pages.delete(url)
    pages.set(url, { page, at: Date.now() })
    const oldest = pages.keys().next().value
    if (pages.size > KEEP_COUNT && oldest) pages.delete(oldest)
    return page
  }
}

function webTool(exaApiKey?: string): Tool<typeof input> {
  const chain = providers(exaApiKey)
  const load = recentPages()
  return {
    name: 'web',
    group: GROUP,
    description: 'Search the web for results or fetch a web page as markdown.',
    parallel: true,
    input,
    act: () => ({ effect: 'read' }),
    async run({ action, query, count = DEFAULT_COUNT, url, offset = 0 }, { signal }) {
      if (action === 'search') {
        if (!query) throw new Error('search requires query.')
        const hits = (await search(chain, { text: query, count }, signal)).slice(0, count)
        return hits.length ? hits.map(hitText).join('\n\n') : 'No results'
      }
      if (!url) throw new Error('fetch requires url.')
      return pagePart(await load(url, signal), offset)
    },
  }
}

export { GROUP as group, webTool }
