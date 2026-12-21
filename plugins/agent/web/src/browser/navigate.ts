import type { Browser } from '@sand/cdp'
import { bytes } from '@sand/util'
import { z } from 'zod'

const MAX_BYTES = 5 * 1024 * 1024
const documentResponse = z.object({
  type: z.literal('Document'), requestId: z.string(), frameId: z.string().optional(),
  response: z.object({ status: z.number(), mimeType: z.string(), url: z.string() }),
})

class PageError extends Error {}
class UnreadablePage extends PageError {}

interface Download {
  url: string
  type: string
  status: number
  body: string
}

type Visit = (url: string, signal: AbortSignal) => Promise<Download>

async function navigate(browser: Browser, url: string): Promise<Download> {
  const { targetId } = await browser.call<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
  const documents: z.infer<typeof documentResponse>[] = []
  let unsubscribe: (() => void) | undefined
  try {
    const { sessionId } = await browser.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    const call = <T>(method: string, params?: object) => browser.call<T>(method, params, sessionId)
    unsubscribe = browser.on(event => {
      if (event.sessionId !== sessionId || event.method !== 'Network.responseReceived') return
      const parsed = documentResponse.safeParse(event.params)
      if (parsed.success) documents.push(parsed.data)
    })
    await call('Network.enable')
    await call('Page.enable')
    const navigation = await call<{ errorText?: string; frameId: string }>('Page.navigate', { url })
    if (navigation.errorText) throw new PageError(navigation.errorText)
    const evaluate = async <T>(expression: string) => {
      const { result, exceptionDetails } = await call<{ result: { value: T }; exceptionDetails?: unknown }>('Runtime.evaluate', { expression, returnByValue: true })
      if (exceptionDetails) throw new Error('Could not read the rendered page')
      return result.value
    }
    let readyAt = 0
    while (true) {
      const state = await evaluate<string>(`location.href === 'about:blank' || document.readyState === 'loading' ? 'loading' : document.body?.innerText?.trim() ? 'text' : 'empty'`)
      if (state !== 'loading') {
        readyAt ||= Date.now()
        if (Date.now() - readyAt >= (state === 'empty' ? 1200 : 100)) break
      }
      await Bun.sleep(50)
    }
    const document = documents.findLast(entry => !entry.frameId || entry.frameId === navigation.frameId)
    if (!document) throw new PageError('No browser response for this page')
    const { status, mimeType, url: finalUrl } = document.response
    const type = mimeType.toLowerCase()
    if (status >= 400) return { url: finalUrl, type, status, body: '' }
    if (type && !/^text\/|html|xml|json|javascript/.test(type)) throw new UnreadablePage(`web_fetch cannot read ${type}`)
    let body: string
    if (type.includes('html')) {
      body = await evaluate<string>(`document.documentElement.outerHTML.slice(0, ${MAX_BYTES + 1})`)
    } else {
      const raw = await call<{ body: string; base64Encoded: boolean }>('Network.getResponseBody', { requestId: document.requestId })
      body = raw.base64Encoded ? Buffer.from(raw.body, 'base64').toString() : raw.body
    }
    if (Buffer.byteLength(body) > MAX_BYTES) throw new UnreadablePage(`The page is bigger than ${bytes(MAX_BYTES)}`)
    return { url: finalUrl, type, status, body }
  } finally {
    unsubscribe?.()
    await browser.call('Target.closeTarget', { targetId }).catch(() => {})
  }
}

export { navigate, PageError, UnreadablePage, type Visit, type Download }
