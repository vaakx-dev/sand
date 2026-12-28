import { findBrowser } from '@sand/cdp'
import { startSand, type Sand } from '@sand/harness'
import { media as mediaService } from '@sand/media/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdir, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { htmlPage, type HtmlRenderEntry } from '../src/contract'
import { maxPageBytes } from '../src/page/limits'
import { startPreviewMedia } from '../src/preview/media-server'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string) => ({ type: 'text', text }) as const

const dot = Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')

const tinyWebm = Uint8Array.fromBase64(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAPTEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggO97AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDFXQYxMYXZmNjMuMS4xMDFEiYhAn0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIbOTySYnwjJOcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QF9eEA4JCwgUC6gUCagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAxc3PVY8CLY8WIbOTySYnwjJNnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAxIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnVCBueBAKO5gQAAgFADAJ0BKkAAQAAARwiFhYiFhIgCAgJ1qgIGxkFcMdITAFVYAP7+pXT/DlT6dvY/WpkY+fcAo5aBAGQA0QEAARAQABgAGFgv9AAIjoAAo5aBAMgA0QEAARAQABgAGFgv9AAIjoAAo5aBASwA0QEAARAQABgAGFgv9AAIjoAAo5aBAZAA0QEAARAQABgAGFgv9AAIjoAAo5aBAfQA0QEAARAQABgAGFgv9AAIjoAAo5aBAlgA0QEAARAQABgAGFgv9AAIjoAAo5aBArwA0QEAARAQFGAAYWC/0AAiOgAAo5aBAyAA0QEAARAQABgAGFgv9AAIjoAAo5aBA4QA0QEAARAQABgAGFgv9AAIjoAAo5aBA+gA0QEAARAQABgAGFgv9AAIjoAAo5aBBEwA0QEAARAQABgAGFgv9AAIjoAAo5aBBLAA0QEAARAQABgAGFgv9AAIjoAAo5aBBRQA0QEAARAQABgAGFgv9AAIjoAAo5aBBXgA0QEAARAQABgAGFgv9AAIjoAAo5aBBdwA0QEAARAQABgAGFgv9AAIjoAAo5aBBkAA0QEAARAQABgAGFgv9AAIjoAAo5aBBqQA0QEAARAQABgAGFgv9AAIjoAAo5aBBwgA0QEAARAQFGAAYWC/0AAiOgAAo5aBB2wA0QEAARAQABgAGFgv9AAIjoAAHFO7a5G7j7OBALeK94EB8YIBsfCBAw==',
)

const fakeMp3 = new TextEncoder().encode('ID3\x03\x00\x00\x00\x00\x00\x00audio-bytes-for-range-test')

type Body = { messages: { content: { type: string; is_error?: boolean; content?: unknown }[] }[] }

const resultOf = (body: string) =>
  (JSON.parse(body) as Body).messages.flatMap(message => message.content).find(block => block.type === 'tool_result')

const call = async (name: string, input: Record<string, unknown>, files: Record<string, string | Uint8Array> = {}) => {
  sand = await startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies: [[{ type: 'call', name, input }], [said('Done.')]] }], {
    plugins: ['ui/chat/html'],
  })
  await Promise.all(Object.entries(files).map(([file, content]) => Bun.write(join(sand.home, file), content)))
  await sand.app.get(tools)!.choose('html', 'always')
  const chat = sand.chat('fake/m')
  await sand.turns.run(chat, 'Show me the chart')
  const entry = chat.path().find(entry => entry.type === 'html-render')?.data as HtmlRenderEntry | undefined
  const shown = entry && (await sand.ask(htmlPage, { session: chat.id, render: entry.id }))
  return { result: resultOf(sand.requests('fake')[1]!), shown }
}

test.skipIf(!(await findBrowser()))('the skill workflow shows the previewed file at its measured height', async () => {
  const skill = await Bun.file(join(import.meta.dir, '../skills/html-render/SKILL.md')).text()
  const calls = Array.from(skill.matchAll(/`(\w+)\((\{.*?\})\)`/g), ([, name, input]) => [
    { type: 'call' as const, name: name!, input: JSON.parse(input!) },
  ])
  sand = await startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies: [...calls, [said('Done.')]] }], {
    plugins: ['ui/chat/html'],
  })
  const page = '<!doctype html><main style="height:237px">Orders</main>'
  await Bun.write(join(sand.home, 'report.html'), page)
  await sand.app.get(tools)!.choose('html', 'always')
  const chat = sand.chat('fake/m')
  await sand.turns.run(chat, 'Show the report')
  const entry = chat.path().find(entry => entry.type === 'html-render')?.data as HtmlRenderEntry | undefined
  expect(entry?.height).toBe(237)
  expect(await sand.ask(htmlPage, { session: chat.id, render: entry!.id })).toContain('Orders')
}, 30_000)

test('html render shows a page passed as markup', async () => {
  const { result, shown } = await call('html', { action: 'render', html: '<p>Sales rose</p>', title: 'Chart' })

  expect(result?.is_error).toBeFalsy()
  expect(shown).toContain('<p>Sales rose</p>')
})

test('html render shows the file when html is its path', async () => {
  const { result, shown } = await call('html', { action: 'render', html: 'chart.html', title: 'Chart' }, { 'chart.html': '<p>Sales rose</p>' })

  expect(result?.is_error).toBeFalsy()
  expect(shown).toContain('<p>Sales rose</p>')
})

test.each(['html', 'path'])('html render shows an image passed as %s', async field => {
  const { result, shown } = await call('html', { action: 'render', [field]: 'dot.png', title: 'Dot' }, { 'dot.png': dot })

  expect(result?.is_error).toBeFalsy()
  expect(shown).toContain(`<img src="data:image/png;base64,${dot.toBase64()}"`)
})

test("html render inlines the project's local stylesheet and script, with the stylesheet's images", async () => {
  const page = '<link rel="stylesheet" href="../style/app.css"><script src="app.js"></script><button class="save">Save</button>'
  const { result, shown } = await call(
    'html',
    { action: 'render', path: 'mock/page.html', title: 'Mock' },
    { 'mock/page.html': page, 'style/app.css': '.save { background: url(dot.png) }', 'style/dot.png': dot, 'mock/app.js': 'document.title = "</script>"' },
  )

  expect(result?.is_error).toBeFalsy()
  expect(shown).toContain(`<style>.save { background: url(data:image/png;base64,${dot.toBase64()}) }</style>`)
  expect(shown).toContain('<script>document.title = "<\\/script>"</script>')
})

test.each(['render', 'preview'])('html %s turns down html that is neither markup nor a file', async action => {
  const { result, shown } = await call('html', { action, html: 'pages/chart.html', title: 'Chart' })

  expect(result).toMatchObject({ is_error: true })
  expect(JSON.stringify(result?.content)).toContain('is neither')
  expect(shown).toBeUndefined()
})

test('html render rewrites local video, source, audio, and poster paths to Range-streamable /media URLs without base64 bloat', async () => {
  sand = await startSand(
    [
      {
        id: 'fake',
        api: 'anthropic',
        models: ['m'],
        replies: [
          [
            {
              type: 'call',
              name: 'html',
              input: { action: 'render', path: 'pages/demo.html', title: 'Media Page' },
            },
          ],
          [said('Done.')],
        ],
      },
    ],
    { plugins: ['ui/chat/html'] },
  )
  const clipPath = join(sand.home, 'clips', 'demo.webm')
  const audioPath = join(sand.home, 'clips', 'tone.mp3')
  const posterPath = join(sand.home, 'clips', 'poster.png')
  await Promise.all([
    Bun.write(clipPath, tinyWebm),
    Bun.write(audioPath, fakeMp3),
    Bun.write(posterPath, dot),
    Bun.write(
      join(sand.home, 'pages', 'demo.html'),
      [
        '<video src="../clips/demo.webm" poster="../clips/poster.png" controls></video>',
        `<video controls><source src="${pathToFileURL(clipPath).href}#t=1" type="video/webm"></video>`,
        '<audio src="../clips/tone.mp3" controls></audio>',
        '<video src="https://example.com/remote.mp4" controls></video>',
      ].join(''),
    ),
  ])
  await sand.app.get(tools)!.choose('html', 'always')
  const chat = sand.chat('fake/m')
  await sand.turns.run(chat, 'Show the media page')

  const result = resultOf(sand.requests('fake')[1]!)
  expect(result?.is_error).toBeFalsy()
  const entry = chat.path().find(item => item.type === 'html-render')?.data as HtmlRenderEntry | undefined
  const shown = entry && (await sand.ask(htmlPage, { session: chat.id, render: entry.id }))
  expect(shown).toBeDefined()
  expect(shown).toContain(`poster="data:image/png;base64,${dot.toBase64()}"`)
  expect(shown).toContain('https://example.com/remote.mp4')
  expect(shown).toContain('playsinline')
  expect(shown).toContain('preload="metadata"')
  expect(shown).not.toContain('data:video/')
  expect(shown).not.toContain('data:audio/')

  const videoUrl = shown!.match(/<video[^>]+src="(\/media\/[^"]+\/demo\.webm)"/)?.[1]
  const sourceUrl = shown!.match(/<source[^>]+src="(\/media\/[^"]+\/demo\.webm)#t=1"/)?.[1]
  const audioUrl = shown!.match(/<audio[^>]+src="(\/media\/[^"]+\/tone\.mp3)"/)?.[1]
  expect(videoUrl).toBeDefined()
  expect(sourceUrl).toBeDefined()
  expect(audioUrl).toBeDefined()

  const videoSlice = await sand.fetch(videoUrl!, { headers: { range: 'bytes=0-15' } })
  expect(videoSlice.status).toBe(206)
  expect(videoSlice.headers.get('content-type')).toBe('video/webm')
  expect(videoSlice.headers.get('accept-ranges')).toBe('bytes')
  expect(videoSlice.headers.get('content-range')).toBe(`bytes 0-15/${tinyWebm.byteLength}`)
  expect(new Uint8Array(await videoSlice.arrayBuffer())).toEqual(tinyWebm.slice(0, 16))

  const audioSlice = await sand.fetch(audioUrl!, { headers: { range: 'bytes=0-9' } })
  expect(audioSlice.status).toBe(206)
  expect(audioSlice.headers.get('content-type')).toBe('audio/mpeg')
  expect(new Uint8Array(await audioSlice.arrayBuffer())).toEqual(fakeMp3.slice(0, 10))
  expect(entry?.mediaHashes?.length).toBe(2)
})

test('html render handles # in direct media paths, HTML entities, query strings, percent-encoding, and leaves picture sources untouched', async () => {
  const { result, shown } = await call(
    'html',
    { action: 'render', path: 'c#proj/take#2.webm', title: 'Hash Path' },
    { 'c#proj/take#2.webm': tinyWebm },
  )
  expect(result?.is_error).toBeFalsy()
  const directUrl = shown?.match(/<video[^>]+src="(\/media\/[^"]+\/take%232\.webm)"/)?.[1]
  expect(directUrl).toBeDefined()
  expect((await sand.fetch(directUrl!, { headers: { range: 'bytes=0-7' } })).status).toBe(206)
  await sand.stop()

  const html = [
    '<video src="clips/a&amp;b.webm?v=2#t=1" poster="clips/my%20poster.png" controls></video>',
    '<video src="clips/my%20clip.webm" controls></video>',
    '<picture><source src="clips/my%20poster.png" srcset="clips/my%20poster.png"><img src="clips/my%20poster.png" alt=""></picture>',
  ].join('')
  const second = await call(
    'html',
    { action: 'render', html, title: 'Encoded Media' },
    { 'clips/a&b.webm': tinyWebm, 'clips/my clip.webm': tinyWebm, 'clips/my poster.png': dot },
  )
  expect(second.result?.is_error).toBeFalsy()
  expect(second.shown).toContain(`poster="data:image/png;base64,${dot.toBase64()}"`)
  expect(second.shown).toMatch(/<video[^>]+src="\/media\/[^"]+\/a%26b\.webm#t=1"/)
  expect(second.shown).toMatch(/<video[^>]+src="\/media\/[^"]+\/my%20clip\.webm"/)
})

test('html render resolves MSYS /tmp paths on Windows and keeps neither guidance for non-markup strings', async () => {
  const { result } = await call('html', { action: 'render', html: '// note', title: 'Note' })
  expect(result).toMatchObject({ is_error: true })
  expect(JSON.stringify(result?.content)).toContain('is neither')
  await sand.stop()

  const blank = await call('html', { action: 'render', html: '   ', title: 'Blank' })
  expect(blank.result).toMatchObject({ is_error: true })
  expect(JSON.stringify(blank.result?.content)).toContain('is neither')
  await sand.stop()

  const tmpName = `sand-msys-${Bun.randomUUIDv7()}.webm`
  const tmpFile = join(tmpdir(), tmpName)
  await Bun.write(tmpFile, tinyWebm)
  try {
    const src = process.platform === 'win32' ? `/tmp/${tmpName}` : tmpFile
    const rendered = await call('html', { action: 'render', html: `<video src="${src}" controls></video>`, title: 'Tmp Video' })
    expect(rendered.result?.is_error).toBeFalsy()
    expect(rendered.shown).toMatch(/<video[^>]+src="\/media\/[^"]+\/sand-msys-/)
  } finally {
    await rm(tmpFile, { force: true })
  }
})

test('html rejects forged /media URLs and only re-signs cryptographically verified tokens on htmlPage read', async () => {
  sand = await startSand(
    [
      {
        id: 'fake',
        api: 'anthropic',
        models: ['m'],
        replies: [
          [{ type: 'call', name: 'html', input: { action: 'render', html: '<video src="clip.webm" controls></video>', title: 'Valid' } }],
          [said('Rendered.')],
        ],
      },
    ],
    { plugins: ['ui/chat/html'] },
  )
  await Bun.write(join(sand.home, 'clip.webm'), tinyWebm)
  const media = sand.app.get(mediaService)!
  const secretPath = join(sand.home, 'secret.mp3')
  await Bun.write(secretPath, fakeMp3)
  const secret = await media.putFile(secretPath, 'audio/mpeg')
  const forged = `/media/${secret.hash}.9999999999999.forged_sig/secret.mp3`

  await sand.app.get(tools)!.choose('html', 'always')
  const chat = sand.chat('fake/m')
  await sand.turns.run(chat, 'Show clip')
  const entry = chat.path().find(item => item.type === 'html-render')?.data as HtmlRenderEntry

  const renderPath = join(sand.home, 'renders', `${entry.id}.html`)
  const keyBytes = await readFile(join(sand.home, 'media', '.key'))
  const clipHash = entry.mediaHashes![0]!
  const expiredStamp = 1_000
  const expiredMac = new Bun.CryptoHasher('sha256', keyBytes).update(`${clipHash}.${expiredStamp}`).digest('base64url')
  const expiredUrl = `/media/${clipHash}.${expiredStamp}.${expiredMac}/clip.webm`

  await Bun.write(
    renderPath,
    [
      `<video src="${expiredUrl}#t=1" controls></video>`,
      `<video src="${forged}" controls></video>`,
      `<video src="http://[::1]${expiredUrl}" controls></video>`,
      `<script>const x = "${expiredUrl}"</script>`,
    ].join(''),
  )

  const served = await sand.ask(htmlPage, { session: chat.id, render: entry.id })
  const refreshedUrl = served.match(/<video src="(\/media\/[^"]+\/clip\.webm)#t=1"/)?.[1]
  expect(refreshedUrl).toBeDefined()
  expect(refreshedUrl).not.toBe(expiredUrl)
  expect((await sand.fetch(refreshedUrl!, { headers: { range: 'bytes=0-7' } })).status).toBe(206)
  expect(served).toContain(`<video src="${forged}" controls></video>`)
  expect(served).toContain(`<video src="http://[::1]${expiredUrl}" controls></video>`)
  expect(served).toContain(`<script>const x = "${expiredUrl}"</script>`)

  await sand.stop()

  const rejected = await call('html', { action: 'render', html: `<video src="${forged}" controls></video>`, title: 'Forged' })
  expect(rejected.result).toMatchObject({ is_error: true })
  expect(rejected.shown).toBeUndefined()
})

test('html render wraps local video and audio files passed directly as path, including videos larger than maxPageBytes', async () => {
  const bigVideo = new Uint8Array(maxPageBytes + 1024)
  bigVideo.set(tinyWebm)
  const { result, shown } = await call(
    'html',
    { action: 'render', path: 'gameplay.webm', title: 'Gameplay' },
    { 'gameplay.webm': bigVideo },
  )

  expect(result?.is_error).toBeFalsy()
  expect(shown).toBeDefined()
  expect(Buffer.byteLength(shown!, 'utf8')).toBeLessThan(64 * 1024)
  const videoUrl = shown!.match(/<video[^>]+src="(\/media\/[^"]+\/gameplay\.webm)"/)?.[1]
  expect(videoUrl).toBeDefined()
  expect(shown).toContain('controls')
  expect(shown).toContain('playsinline')

  const head = await sand.fetch(videoUrl!, { method: 'HEAD' })
  expect(head.status).toBe(200)
  expect(head.headers.get('content-type')).toBe('video/webm')
  expect(head.headers.get('content-length')).toBe(String(bigVideo.byteLength))

  await sand.stop()

  const audio = await call('html', { action: 'render', path: 'voice.mp3', title: 'Audio' }, { 'voice.mp3': fakeMp3 })
  expect(audio.result?.is_error).toBeFalsy()
  const audioUrl = audio.shown?.match(/<audio[^>]+src="(\/media\/[^"]+\/voice\.mp3)"/)?.[1]
  expect(audioUrl).toBeDefined()
  expect(audio.shown).toContain('controls')
})

test('html render rejects invalid, missing, empty, non-media, symlink-to-non-media, and network media paths', async () => {
  const cases: { name: string; html: string; files?: Record<string, string | Uint8Array>; setup?: (home: string) => Promise<boolean> }[] = [
    { name: 'non-media file', html: '<video src="secret.env" controls></video>', files: { 'secret.env': 'API_KEY=secret' } },
    { name: 'missing local video', html: '<video src="missing.mp4" controls></video>' },
    { name: 'empty video', html: '<video src="empty.mp4" controls></video>', files: { 'empty.mp4': new Uint8Array(0) } },
    { name: 'network UNC path', html: '<video src="\\\\evil-host\\share\\clip.mp4" controls></video>' },
    { name: 'remote file URL host', html: '<video src="file://evil-host/share/clip.mp4" controls></video>' },
    {
      name: 'directory target',
      html: '<video src="folder.mp4" controls></video>',
      setup: async home => {
        await mkdir(join(home, 'folder.mp4'), { recursive: true })
        return true
      },
    },
    {
      name: 'symlink to non-media file',
      html: '<video src="trick.mp4" controls></video>',
      files: { 'secret.env': 'TOP_SECRET=1' },
      setup: async home => {
        try {
          await symlink(join(home, 'secret.env'), join(home, 'trick.mp4'))
          return true
        } catch {
          return false
        }
      },
    },
    {
      name: 'poster symlink to non-media file',
      html: '<video src="clip.webm" poster="trick.png" controls></video>',
      files: { 'clip.webm': tinyWebm, 'secret.env': 'TOP_SECRET=1' },
      setup: async home => {
        try {
          await symlink(join(home, 'secret.env'), join(home, 'trick.png'))
          return true
        } catch {
          return false
        }
      },
    },
  ]

  for (const item of cases) {
    sand = await startSand(
      [{ id: 'fake', api: 'anthropic', models: ['m'], replies: [[{ type: 'call', name: 'html', input: { action: 'render', html: item.html, title: item.name } }], [said('Done.')]] }],
      { plugins: ['ui/chat/html'] },
    )
    if (item.files) {
      await Promise.all(Object.entries(item.files).map(([file, content]) => Bun.write(join(sand.home, file), content)))
    }
    const ready = item.setup ? await item.setup(sand.home) : true
    if (!ready) {
      await sand.stop()
      continue
    }
    await sand.app.get(tools)!.choose('html', 'always')
    const chat = sand.chat('fake/m')
    await sand.turns.run(chat, `Test ${item.name}`)
    const result = resultOf(sand.requests('fake')[1]!)
    expect(result?.is_error, `expected error for ${item.name}`).toBe(true)
    expect(chat.path().find(entry => entry.type === 'html-render')).toBeUndefined()
    await sand.stop()
  }
})

test('preview media server streams verified allowlisted hashes with 206 ranges and blocks forged or unreferenced hashes', async () => {
  sand = await startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies: [[said('ok')]] }], { plugins: ['ui/chat/html'] })
  const media = sand.app.get(mediaService)!
  const allowedPath = join(sand.home, 'allowed.webm')
  const otherPath = join(sand.home, 'other.webm')
  await Promise.all([Bun.write(allowedPath, tinyWebm), Bun.write(otherPath, fakeMp3)])
  const allowed = await media.putFile(allowedPath, 'video/webm')
  const other = await media.putFile(otherPath, 'audio/mpeg')
  const signedAllowed = media.sign!(allowed.hash, 'allowed.webm')
  const signedOther = media.sign!(other.hash, 'other.mp3')
  const forged = `/media/${other.hash}.9999999999999.forged_sig/other.mp3`

  const preview = startPreviewMedia(`<video src="${signedAllowed}"></video><video src="${forged}"></video>`, media)
  try {
    const rewrittenUrl = preview.html.match(/src="(http:\/\/127\.0\.0\.1:\d+\/media\/[^"]+)"/)?.[1]
    expect(rewrittenUrl).toBeDefined()
    expect(preview.html).toContain(`<video src="${forged}"></video>`)
    const origin = new URL(rewrittenUrl!).origin

    const slice = await fetch(rewrittenUrl!, { headers: { range: 'bytes=0-11' } })
    expect(slice.status).toBe(206)
    expect(slice.headers.get('content-type')).toBe('video/webm')
    expect(new Uint8Array(await slice.arrayBuffer())).toEqual(tinyWebm.slice(0, 12))

    const blocked = await fetch(`${origin}${signedOther}`)
    expect(blocked.status).toBe(404)
    const blockedForged = await fetch(`${origin}${forged}`)
    expect(blockedForged.status).toBe(404)
  } finally {
    preview.close()
  }
})

test('html preview captures valid and corrupted local videos without hanging', async () => {
  if (!(await findBrowser())) return
  const { result } = await call('html', { action: 'preview', path: 'clip.webm' }, { 'clip.webm': tinyWebm })
  expect(result?.is_error).toBeFalsy()
  const content = result?.content as { type: string; text?: string }[] | undefined
  const text = content?.find(block => block.type === 'text')?.text ?? ''
  expect(text).toContain('Console: no output.')
  expect(content?.some(block => block.type === 'image')).toBe(true)
  await sand.stop()

  const corrupt = await call(
    'html',
    { action: 'preview', html: '<video controls><source src="broken.webm" type="video/webm"></video>' },
    { 'broken.webm': new TextEncoder().encode('not-a-real-webm-stream') },
  )
  expect(corrupt.result?.is_error).toBeFalsy()
  const corruptContent = corrupt.result?.content as { type: string }[] | undefined
  expect(corruptContent?.some(block => block.type === 'image')).toBe(true)
}, 30_000)
