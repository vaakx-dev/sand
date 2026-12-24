import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleaner, correction } from '../src/words'
import { endpoint, refine } from '../src/runtime/cleanup'
import { terms, workspace } from '../src/runtime/vocabulary'

const dictionary = [{ source: 'dry dock', term: 'drydock' }, { source: 'astro', term: 'Astra' }]

test('cleanup keeps intentional repeats, code, and boundaries while correcting speech', () => {
  const clean = cleaner(dictionary, ['buildGraph', 'TaskRunner', 'Library', 'River', 'LICENSE', 'README', 'render', 'HTTP', 'data_set', 'runner.ts'])
  expect(clean('Um, uh, er, erm, hmm.')).toBe('')
  expect(clean('Uh. we we need the the buildgraph ,astro !')).toBe('we need the buildGraph, Astra!')
  expect(clean('it it uses Dry Dock and taskrunner.')).toBe('it uses drydock and TaskRunner.')
  expect(clean('Render the river library license and read me the http data_set in runner.ts.')).toBe('Render the river library license and read me the HTTP data_set in runner.ts.')
  const unchanged = 'I had had a very very good summer. astronomy, astro_lab, uh-oh, dry docking, `astro um`, node:fs at 3:15, https://example.org/astro.'
  expect(clean(unchanged)).toBe(unchanged)
})

test('grouped numbers stay intact next to prose punctuation', () => {
  const clean = cleaner([], [])
  expect(clean('There are 1,000 items,including 1,234,567 units and 1,000.50 points.')).toBe('There are 1,000 items, including 1,234,567 units and 1,000.50 points.')
})

test.each(["'", '’'])('stuttered contractions collapse with %s', mark => {
  const clean = cleaner([], [])
  expect(clean(`that${mark}s that${mark}s good, let${mark}s let${mark}s go`)).toBe(`that${mark}s good, let${mark}s go`)
})

test.each([['bug', 'test'], ['staging', 'production'], ['build', 'field']])('a change of mind from %s to %s is not a spelling correction', (before, after) => {
  expect(correction(`Use ${before} now`, `Use ${after} now`)).toBeUndefined()
})

test.each([['parakit', 'Parakeet'], ['tsr', 'tsrs'], ['v r u i', 'VRUI']])('learns a close spelling or spelled identifier: %s', (source, term) => {
  expect(correction(source, term)).toEqual({ source, term })
})

test('learns small spelling changes without treating numbers or new sentences as corrections', () => {
  expect(correction('Open dry dock.', 'Open drydock.')).toEqual(dictionary[0])
  expect(correction('ask foo', 'ask Foo')).toEqual({ source: 'foo', term: 'Foo' })
  expect(correction('use astro here', 'use Astra here')).toEqual(dictionary[1])
  for (const [before, after] of [
    ['Open the door', 'Run our tests'], ['take the train', 'take a train'], ['a 10', 'a 12'], ['tag v2', 'tag v3'],
    ['Hello', 'Hello there'], ['Do it', 'Do it.'], ['Show code', 'Show'], ['move fast', 'slow down'],
  ] as const) expect(correction(before, after)).toBeUndefined()
})

test('vocabulary prioritizes names, recent code and git changes, without depending on a repo', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'voice-workspace-'))
  try {
    const git = async (...args: string[]) => {
      const proc = Bun.spawn(['git', ...args], { cwd: folder, stderr: 'pipe' })
      if (await proc.exited) throw new Error(await new Response(proc.stderr).text())
    }
    await Bun.write(join(folder, 'package.json'), JSON.stringify({ name: 'desk-tools', dependencies: { graphkit: '1' } }))
    await Bun.write(join(folder, 'runner.ts'), '')
    const file = join(folder, 'src', 'changed.ts')
    await Bun.write(file, 'initial')
    expect(await workspace(folder)).toContain('runner.ts')
    await git('init', '-q')
    await git('add', '.')
    await git('-c', 'user.name=Example', '-c', 'user.email=example@example.org', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'initial')
    await Bun.write(file, 'edited')
    const project = await workspace(folder)
    const messages = ['oldWord', '', '', '', '', 'add makeChart, StatusView, data_set, new-tab, `render` and `astra`']
    const words = terms(dictionary, ['River', 'Robin'], messages, [...project, ...Array.from({ length: 100 }, (_, i) => `file${i}`)])
    expect(words).toHaveLength(80)
    expect(words).toEqual(expect.arrayContaining(['River', 'Robin', 'Astra', 'makeChart', 'StatusView', 'data_set', 'new-tab', 'render', 'changed.ts', 'desk-tools', 'graphkit', 'runner.ts']))
    expect(words).not.toContain('oldWord')
    expect(words).not.toContain('astra')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
  expect(await workspace(folder)).toEqual([folder.split(/[\\/]/).at(-1)!])
})

test('only loopback and private IP literals can receive cleanup requests', () => {
  for (const url of ['https://example.org', 'https://127.0.0.1.example.org', 'http://172.32.0.1', 'http://192.168.0.1@public.example', 'http://key@localhost', 'file:///tmp']) {
    expect(() => endpoint(url)).toThrow()
  }
  expect(endpoint('http://192.168.0.9:1234/v1/').pathname).toBe('/v1/chat/completions')
})

test('local cleanup skips short clips, handles a correction, and falls back on answers, redirects and stalls', async () => {
  let requests = 0
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      if (request.method !== 'POST') return new Response(null, { status: 404 })
      requests++
      const body = await request.json()
      if (body.model === 'slow') await Bun.sleep(1800)
      if (body.model === 'redirect') return Response.redirect(new URL('/other', request.url))
      const content = body.model === 'answer' ? 'What do you mean?' : 'four'
      return Response.json({ choices: [{ message: { content } }] })
    },
  })
  const run = (text: string, cleanupModel = 'edit') => refine(text, [], { cleanupUrl: server.url.origin, cleanupModel }, new AbortController().signal)
  try {
    expect(await run('Open the panel')).toBe('Open the panel')
    expect(requests).toBe(0)
    expect(await run('three, no wait, four')).toBe('four')
    const words = 'make it three, no wait, four'
    expect(await run(words, 'answer')).toBe(words)
    expect(await run(words, 'redirect')).toBe(words)
    expect(requests).toBe(3)
    const start = performance.now()
    expect(await run(words, 'slow')).toBe(words)
    expect(performance.now() - start).toBeLessThan(1500)
  } finally {
    server.stop(true)
  }
})
