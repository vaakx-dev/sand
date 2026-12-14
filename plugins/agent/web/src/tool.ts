import type { Tool } from '@sand/tools/contract'
import { clip } from '@sand/util'
import { z } from 'zod'
import { download } from './fetch/download'
import { pageOf, pagePart, type Page } from './fetch/page'
import type { Hit } from './search/hit'
import { providers, search } from './search/providers'

const GROUP = 'web'
const DEFAULT_COUNT = 8
const SNIPPET_LENGTH = 200
const KEEP_MS = 15 * 60_000
const KEEP_COUNT = 20

const searchInput = z.object({
  query: z.string().min(1).describe('What to search for in a few specific words'),
  count: z.number().int().min(1).max(10).optional().describe('How many results to return, up to 10 (default 8)'),
})

const fetchInput = z.object({
  url: z.string().min(1).describe('http or https URL of the page'),
  offset: z.number().int().min(0).optional().describe('Character offset for reading further into a long page (default 0)'),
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

function webSearchTool(exaApiKey?: string): Tool<typeof searchInput> {
  const chain = providers(exaApiKey)
  return {
    name: 'web_search',
    group: GROUP,
    description: 'Search the web for results.',
    parallel: true,
    input: searchInput,
    act: () => ({ effect: 'read' }),
    async run({ query, count = DEFAULT_COUNT }, { signal }) {
      const hits = (await search(chain, { text: query, count }, signal)).slice(0, count)
      return hits.length ? hits.map(hitText).join('\n\n') : 'No results'
    },
  }
}

function webFetchTool(): Tool<typeof fetchInput> {
  const load = recentPages()
  return {
    name: 'web_fetch',
    group: GROUP,
    description: 'Fetch a web page as markdown.',
    parallel: true,
    input: fetchInput,
    act: () => ({ effect: 'read' }),
    async run({ url, offset = 0 }, { signal }) {
      return pagePart(await load(url, signal), offset)
    },
  }
}

function webTools(exaApiKey?: string): Tool[] {
  return [webSearchTool(exaApiKey), webFetchTool()]
}

export { GROUP as group, webFetchTool, webSearchTool, webTools }
