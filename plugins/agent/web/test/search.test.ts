import { expect, test } from 'bun:test'
import type { Visit } from '../src/browser/navigate'
import { createSearch } from '../src/search/search'

const signal = new AbortController().signal
const target = 'https://example.org/guide?x=1&y=2'
const redirect = Buffer.from(target).toString('base64url')
const bing = `<li class="b_algo"><h2><a href="/ck/a?u=a1${redirect}">A <strong>guide</strong></a></h2><div class="b_caption"><p>${'Useful. '.repeat(80)}</p></div></li>`
const duck = `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(target)}">Guide</a><span class="result__snippet">One <b>two</b></span></div>`
const yahoo = `<div class="algo"><h3 class="title"><a aria-label="A guide" href="https://r.search.yahoo.com/path/RU=${encodeURIComponent(target)}/RK=2"><span>example.org</span>A guide</a></h3><div class="compText"><p>Useful</p></div></div>`
const page = (body: string) => ({ url: 'https://search.example.org/', status: 200, type: 'text/html', body })

test('four parallel readers share one search, with unwrapped links and rich snippets until expiry', async () => {
  let now = 0
  let calls = 0
  const search = createSearch([async () => page(duck.replace('Guide', `${++calls} guide`).replace('One', 'Useful. '.repeat(80)))], () => now)
  const reads = await Promise.all(Array.from({ length: 4 }, () => search('guide', signal)))
  for (const hits of reads) {
    expect(hits[0]).toMatchObject({ title: '1 guide', url: target })
    expect(hits[0]!.snippet.length).toBeGreaterThan(500)
    expect(hits[0]!.snippet.length).toBeLessThanOrEqual(600)
  }
  now = 299_999
  expect(await search('guide', signal)).toEqual(reads[0]!)
  now++
  expect((await search('guide', signal))[0]?.title).toBe('2 guide')
})

test('a challenged engine rests for 1, 5, then 15 minutes and recovers independently', async () => {
  let now = 0
  let challenged = true
  const attempts: number[] = []
  const visit: Visit = async url => {
    if (url.includes('yahoo')) return page(yahoo)
    attempts.push(now)
    return page(challenged ? '<title>Just a moment...</title>' : duck)
  }
  const search = createSearch([visit], () => now)
  for (now of [0, 59_999, 60_000, 359_999, 360_000, 1_259_999]) {
    expect(await search(String(now), signal)).toEqual([{ title: 'A guide', url: target, snippet: 'Useful' }])
  }
  expect(attempts).toEqual([0, 60_000, 360_000])
  challenged = false
  now++
  expect((await search('recovered', signal))[0]?.title).toBe('Guide')
  challenged = true
  await search('another challenge', signal)
  now += 60_000
  challenged = false
  expect((await search('reset', signal))[0]?.title).toBe('Guide')
})

test('a malformed Yahoo redirect leaves the remaining results usable', async () => {
  const broken = yahoo.replace(encodeURIComponent(target), '%zz')
  const search = createSearch([async url => page(url.includes('yahoo') ? broken + yahoo : '<title>Captcha</title>')])
  expect(await search('guide', signal)).toEqual([{ title: 'A guide', url: target, snippet: 'Useful' }])
})

test('exhausted search engines report a search failure with the reason', async () => {
  const search = createSearch([async () => page('<title>Captcha</title>')])
  await expect(search('guide', signal)).rejects.toThrow(/search failed: .*human verification/)
})

test('a full page of unrelated results does not displace matching results', async () => {
  const unrelated = [1, 2, 3].map(n => duck.replace('Guide', 'Balloons').replace('guide', 'balloons' + n)).join('')
  const search = createSearch([async url => page(url.includes('duckduckgo') ? unrelated : yahoo)])
  expect((await search('seasonal guide', signal))[0]?.title).toBe('A guide')
})

test('empty challenge results and engine errors rotate before switching browsers', async () => {
  const attempts: string[] = []
  const search = createSearch([async url => {
    attempts.push(new URL(url).hostname)
    if (url.includes('duckduckgo')) throw new Error('Search failed')
    return page('<body>Checking your connection</body>')
  }, async url => page(url.includes('bing') ? bing : '<title>Captcha</title>')])
  expect((await search('guide', signal))[0]?.url).toBe(target)
  expect(attempts).toEqual(['html.duckduckgo.com', 'search.yahoo.com', 'www.bing.com'])
})
