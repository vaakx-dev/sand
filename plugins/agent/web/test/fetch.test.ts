import { expect, test } from 'bun:test'
import { createFetch } from '../src/fetch/download'
import { pagePart } from '../src/fetch/page'

const url = 'https://example.org/article'
const signal = new AbortController().signal
const html = (body: string, status = 200) => ({ url, status, type: 'text/html', body: `<html><body>${body}</body></html>` })

test('rendered article tables keep columns, inline formatting, pipes and links', async () => {
  const table = `<table><thead><tr><th>Fruit</th><th>Color</th></tr></thead>
    <tbody><tr><td><a href="/apple">Apple</a></td><td>Red | green</td></tr><tr><td><b>Plum</b></td><td></td></tr></tbody></table>`
  const load = createFetch([async () => html(`<article><p>${'Read the seasonal guide. '.repeat(15)}</p>${table}</article>`)])
  expect((await load(url, signal)).text).toContain('| Fruit | Color |\n| --- | --- |\n| [Apple](https://example.org/apple) | Red \\| green |\n| **Plum** |  |')
})

test.each(['application/json', 'text/markdown', 'application/xml', 'text/plain'])('%s keeps whitespace, markup and offsets', async type => {
  const body = '  <raw>\n' + 'a'.repeat(20_000) + '\n'
  const load = createFetch([async () => ({ url, status: 200, type, body })])
  const page = await load(url, signal)
  expect(page.text).toBe(body)
  expect(pagePart(page, 0)).toContain('Call web_fetch with offset 20000')
  expect(pagePart(page, 20_000)).toBe(`URL: ${url}\n\n${body.slice(20_000)}`)
})

test.each([
  html('<title>Just a moment...</title>'), html('<div class="cf-turnstile">Checking</div>'),
  html('<iframe src="https://geo.captcha-delivery.com/captcha/"></iframe>'), html('<title>Captcha</title>Verify'),
  html('Blocked', 403), html('Checking', 503), html('<script>start()</script>'), html('Please enable JavaScript'),
])('a blocked or empty page switches browsers', async response => {
  const load = createFetch([async () => response, async () => html('<article>Readable</article>')])
  expect((await load(url, signal)).text).toBe('Readable')
})

test('one stopped reader does not cancel another or cache a failure', async () => {
  let calls = 0
  const release = Promise.withResolvers<void>()
  const load = createFetch([async (_, active) => {
    if (++calls === 1) throw new Error('Crashed')
    await release.promise
    active.throwIfAborted()
    return html(`Edition ${calls}`)
  }])
  await expect(load(url, signal)).rejects.toThrow('Crashed')
  const stop = new AbortController()
  const first = load(url, stop.signal)
  const second = load(url, signal)
  stop.abort()
  await expect(first).rejects.toThrow()
  release.resolve()
  expect((await second).text).toBe('Edition 2')
  expect((await load(url, signal)).text).toBe('Edition 2')
})
