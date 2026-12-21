import { clip } from '@sand/util'
import { parseHTML } from 'linkedom'

interface Hit {
  title: string
  url: string
  snippet: string
}

const engines = [
  { url: 'https://html.duckduckgo.com/html/?q=', link: '.result:not(.result--ad) .result__a[href]', row: '.result', snippet: '.result__snippet' },
  { url: 'https://search.yahoo.com/search?p=', link: '.algo h3.title a[href]', row: '.algo', snippet: '.compText p' },
  { url: 'https://www.bing.com/search?q=', link: '.b_algo h2 a[href]', row: '.b_algo', snippet: '.b_caption p, p.b_lineclamp2' },
]

function destination(href: string, base: string) {
  let url = URL.parse(href, base)
  if (!url) return
  if (/(^|\.)duckduckgo\.com$/.test(url.hostname) && url.pathname.startsWith('/l/')) {
    url = URL.parse(url.searchParams.get('uddg') ?? '')
  } else if (url.hostname === 'r.search.yahoo.com') {
    const encoded = /\/RU=([^/]+)/.exec(url.pathname)?.[1]
    if (!encoded) return
    try {
      url = URL.parse(decodeURIComponent(encoded))
    } catch {
      return
    }
  } else if (/(^|\.)bing\.com$/.test(url.hostname) && url.pathname === '/ck/a') {
    const encoded = url.searchParams.get('u') ?? ''
    url = URL.parse(encoded.startsWith('a1') ? Buffer.from(encoded.slice(2), 'base64url').toString() : encoded)
  }
  if (url && /^https?:$/.test(url.protocol)) return url.href
}

function text(element: Element | null | undefined) {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
}

function results(engine: typeof engines[number], body: string, query: string) {
  const { document } = parseHTML(body)
  const hits = new Map<string, Hit>()
  for (const link of document.querySelectorAll(engine.link)) {
    const title = link.getAttribute('aria-label')?.replace(/\s+/g, ' ').trim() || text(link)
    const url = destination(link.getAttribute('href') ?? '', engine.url)
    if (!url || !title || hits.has(url)) continue
    const snippet = text(link.closest(engine.row)?.querySelector(engine.snippet))
    hits.set(url, { title, url, snippet: snippet.length > 600 ? clip(snippet, 599) : snippet })
    if (hits.size === 10) break
  }
  if (!hits.size && !document.querySelector('.no-results, .b_no')) throw new Error('No recognizable search results')
  const found = [...hits.values()]
  const words = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
  if (found.length >= 3 && words.length >= 2) {
    const content = found.map(hit => [hit.title, hit.url, hit.snippet].join(' ')).join(' ').toLowerCase()
    if (!words.some(word => content.includes(word))) throw new Error('Search results did not match the query')
  }
  return found
}

export { engines, results, type Hit }
