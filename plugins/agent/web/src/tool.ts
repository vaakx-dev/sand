import type { Tool } from '@sand/tools/contract'
import { z } from 'zod'
import type { Visit } from './browser/navigate'
import { createFetch } from './fetch/download'
import { pagePart } from './fetch/page'
import type { Hit } from './search/results'
import { createSearch } from './search/search'

const GROUP = 'web'
const DEFAULT_COUNT = 8

const searchInput = z.object({
  query: z.string().min(1).describe('What to search for in a few specific words'),
  count: z.number().int().min(1).max(10).optional().describe('How many results to return, up to 10 (default 8)'),
})

const fetchInput = z.object({
  url: z.string().min(1).describe('http or https URL of the page'),
  offset: z.number().int().min(0).optional().describe('Character offset for reading further into a long page (default 0)'),
})

function hitText({ title, url, snippet }: Hit, index: number) {
  return [`${index + 1}. ${title || url}`, `   ${url}`, snippet && `   ${snippet}`].filter(Boolean).join('\n')
}

function webSearchTool(browsers: Visit[]): Tool<typeof searchInput> {
  const search = createSearch(browsers)
  return {
    name: 'web_search',
    group: GROUP,
    description: 'Search the web for results.',
    parallel: true,
    input: searchInput,
    act: () => ({ effect: 'read' }),
    async run({ query, count = DEFAULT_COUNT }, { signal }) {
      const hits = (await search(query.trim(), signal)).slice(0, count)
      return hits.length ? hits.map(hitText).join('\n\n') : 'No results'
    },
  }
}

function webFetchTool(browsers: Visit[]): Tool<typeof fetchInput> {
  const load = createFetch(browsers)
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

function webTools(browsers: Visit[]): Tool[] {
  return [webSearchTool(browsers), webFetchTool(browsers)]
}

export { GROUP as group, webTools }
