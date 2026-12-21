import { type Download, UnreadablePage, type Visit } from './navigate'

const WALL_TITLE = /^(just a moment|attention required|access denied|captcha|security check|verify (that )?you are human|checking your browser|human verification)/i
const WALL_MARKUP = /\/cdn-cgi\/challenge-platform\/|captcha-delivery\.com\/captcha|id=["'](?:challenge-form|cf-challenge-running|anomaly-modal)|class=["'](?:cf-turnstile|g-recaptcha|h-captcha)|verify (?:that )?you(?:'re| are) (?:not a bot|human)|enable javascript and cookies to continue/i

function checkResponse(page: Download) {
  if (page.status >= 400) throw new Error(`${page.url} answered HTTP ${page.status}`)
  if (!page.body.trim()) throw new Error('The page was empty')
  if (!page.type.includes('html')) return
  const title = /<title[^>]*>\s*([^<]*)/i.exec(page.body)?.[1] ?? ''
  if (WALL_TITLE.test(title) || WALL_MARKUP.test(page.body)) throw new Error('The site asked for human verification')
}

async function acrossBrowsers<T>(operation: 'search' | 'fetch', browsers: Visit[], signal: AbortSignal, read: (visit: Visit) => Promise<T>) {
  const failures: string[] = []
  for (const visit of browsers) {
    signal.throwIfAborted()
    try {
      return await read(visit)
    } catch (error) {
      signal.throwIfAborted()
      if (operation === 'fetch' && error instanceof UnreadablePage) throw error
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  const message = operation === 'search' ? 'Web search failed' : 'Could not read the web page'
  throw new Error(`${message}: ${failures.join('; ')}`)
}

export { acrossBrowsers, checkResponse }
