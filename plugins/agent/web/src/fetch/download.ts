import type { Visit } from '../browser/navigate'
import { acrossBrowsers, checkResponse } from '../browser/response'
import { cached } from '../cache'
import { pageOf } from './page'

function createFetch(browsers: Visit[]) {
  const load = cached((url, signal) => acrossBrowsers('fetch', browsers, signal, async visit => {
    const response = await visit(url, signal)
    checkResponse(response)
    const page = pageOf(response)
    if (!page.text.trim() || /^(please )?enable javascript\b/i.test(page.text.trim())) throw new Error('The page has no readable content')
    return page
  }), 20)
  return (url: string, signal: AbortSignal) => {
    const target = URL.parse(url)
    if (!target || !/^https?:$/.test(target.protocol)) throw new Error(`web_fetch reads http and https URLs, and ${url} is not one`)
    return load(target.href, signal)
  }
}

export { createFetch }
