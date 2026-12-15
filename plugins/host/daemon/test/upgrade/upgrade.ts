import { extractBundle } from '@sand/boot/build'
import { addonAsset, appVersion, bundleAsset, readyRelease, ripgrepBinary } from '@sand/util/release'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { appendFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Build, coreBuild, previousBuild, repoRoot, sourceBuild, thisBuild } from './builds'
import { diagramReply, renderFiles } from './files'
import { fakeGithub } from './github'
import { ask, damagedCopies, health, install, makeSand, remove, type Sand, sand, script, settledHealth, start, unpacked, update } from './sand'

const minute = 60_000
const wantedAddons = ['git', 'file-viewer']
const rollbackLines = ['went back to the previous sand build', 'is not healthy']

const github = fakeGithub()
const homes: Sand[] = []
let work: string
let previous: Build
let current: Build
let later: Promise<Build> | undefined
let laterCore: Promise<Build> | undefined

const variant = (root: string) => appendFile(join(root, 'plugins', 'host', 'daemon', 'src', 'host', 'settings.ts'), `\nexport const upgradeVariant = ${Date.now()}\n`)

const laterBuild = () => (later ??= sourceBuild(join(work, 'later'), variant))

const laterCoreBuild = () => (laterCore ??= coreBuild(current, join(work, 'later-core'), variant))

beforeAll(async () => {
  work = await mkdtemp(join(realpathSync.native(tmpdir()), 'sand-upgrade-work-'))
  ;[previous, current] = await Promise.all([previousBuild(), thisBuild(join(work, 'current'))])
  console.log(`previous build ${previous.id}, this build ${current.id}`)
}, 20 * minute)

afterAll(async () => {
  for (const home of homes) await remove(home, github)
  github.stop()
  if (github.missed.length) console.log(`the fake GitHub had nothing for:\n${[...new Set(github.missed)].join('\n')}`)
  await rm(work, { recursive: true, force: true })
}, 5 * minute)

const freshSand = async () => {
  const made = await makeSand()
  homes.push(made)
  return made
}

const installed = async (target: Sand, tag: string, build: Build) => {
  const done = await install(target, github, tag, build)
  if (!done.current?.startsWith(build.id)) throw new Error(`the install script did not install build ${build.id}:\n${done.output}`)
  const report = await start(target, github)
  expect(report.failedPlugins).toEqual([])
  return report
}

const withSand = (body: (target: Sand) => Promise<void>) => async () => {
  const target = await freshSand()
  try {
    await body(target)
  } catch (error) {
    const tail = (await target.log()).split('\n').slice(-80).join('\n')
    console.log(`server.log of ${target.home}:\n${tail}`)
    throw error
  }
}

const useDatabase = async (target: Sand) => {
  const sent = await ask<{ thread: string }>(target, 'thread.start', { cwd: target.home, prompt: 'Remember this chat across the update', origin: 'user', clientRequestId: crypto.randomUUID() })
  const agent = await ask<{ id: string }>(target, 'agent.create', { role: 'bot', name: 'Upgrade bot' })
  return { thread: sent.thread, agent: agent.id }
}

const gateCommand = (gate: string) => `while [ ! -f '${gate.replaceAll('\\', '/')}' ]; do sleep 0.2; done; echo opened`

const watchSilence = (target: Sand) => {
  let longest = 0
  let since: number | undefined
  let watching = true
  const watched = (async () => {
    while (watching) {
      const answered = await health(target).then(
        () => true,
        () => false,
      )
      const now = Date.now()
      if (!answered) since ??= now
      if (answered && since !== undefined) longest = Math.max(longest, now - since)
      if (answered) since = undefined
      await Bun.sleep(100)
    }
  })()
  return async () => {
    watching = false
    await watched
    return longest
  }
}

const expectNoRollback = (log: string) => {
  for (const line of rollbackLines) expect(log).not.toContain(line)
}

const addonStamp = (target: Sand, id: string) => Bun.file(join(target.home, 'plugins', id, 'sand-addon.json')).json() as Promise<{ hash: string }>

test('the core archive contains no development files', async () => {
  const entries = await new Bun.Archive(await Bun.file(join(current.folder, bundleAsset)).bytes()).files()
  const paths = [...entries.keys()]
  expect(paths.filter(path => /^(apps\/(android|bench)|packages\/harness)\/|(^|\/)node_modules\/playwright(-core)?\//.test(path))).toEqual([])
  expect(paths.filter(path => /\/(test|tests|bench|benchmarks|__fixtures__)\/|\.(test|spec|bench)\.[cm]?[jt]sx?$/.test(path))).toEqual([])
  expect(entries.has('node_modules/@mixmark-io/domino/lib/index.js')).toBe(true)
})

const addonPaths = async (id: string) => {
  const archive = new Bun.Archive(await Bun.file(join(current.folder, addonAsset(id))).bytes())
  return [...(await archive.files()).keys()]
}

test('file viewer ships browser workers without alternate engines or native canvas', async () => {
  const paths = await addonPaths('file-viewer')
  expect(paths.filter(path => path.includes('sql.js/dist/'))).toEqual([
    'node_modules/sql.js/dist/sql-wasm.js',
    'node_modules/sql.js/dist/sql-wasm.wasm',
    'node_modules/sql.js/dist/worker.sql-wasm.js',
  ])
  expect(paths.filter(path => /@napi-rs\/canvas|pdfjs-dist\/legacy\//.test(path))).toEqual([])
  expect(paths).toContain('node_modules/pdfjs-dist/build/pdf.worker.min.mjs')
  expect(paths).toContain('node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG')
})

test('mermaid ships its core chunks without demos or standalone builds', async () => {
  const paths = await addonPaths('mermaid')
  expect(paths.filter(path => /cytoscape-fcose\/demo\/|mermaid(-parser)?(\.esm|(?:\.min)?\.js$)/.test(path))).toEqual([])
  expect(paths).toContain('node_modules/mermaid/dist/mermaid.core.mjs')
  expect(paths).toContain('node_modules/cytoscape-fcose/cytoscape-fcose.js')
  expect(paths).toContain('node_modules/@mermaid-js/parser/dist/mermaid-parser.core.mjs')
})

test(
  'the extracted core boots offline and loads add-ons from the local release',
  withSand(async target => {
    const addons = [...wantedAddons, 'mermaid']
    await script(target, [[{ type: 'text', text: diagramReply }]])
    const root = join(work, 'unpacked')
    await extractBundle(await Bun.file(join(current.folder, bundleAsset)).bytes(), root)
    await readyRelease(root)
    await Bun.write(ripgrepBinary(root), Bun.file(ripgrepBinary(repoRoot)))
    expect(Bun.resolveSync('@sand/file-viewer/contract', root)).toStartWith(root)
    github.point(`v${await appVersion(root)}`, current.folder)
    try {
      const started = await unpacked(target, github, root, 'serve')
      expect(started.code, started.output).toBe(0)
      expect(await settledHealth(target, Date.now() + minute)).toMatchObject({ runtime: 'ready', web: true, failedPlugins: [] })
      const added = await unpacked(target, github, root, 'addons', 'install', ...addons)
      expect(added.code, added.output).toBe(0)
      for (const id of addons) expect((await addonStamp(target, id)).hash).toBe(current.addons[id]!)
      expect(await ask(target, 'git.status', { cwd: target.home })).toMatchObject({ local: { repo: false } })
      expect(await health(target)).toMatchObject({ runtime: 'ready', web: true, failedPlugins: [] })
      const title = 'Harbor records'
      await ask(target, 'thread.start', { cwd: target.home, model: 'replay/m', title, prompt: 'Show the files', origin: 'user', clientRequestId: crypto.randomUUID() })
      await renderFiles(target.home, started.output.match(/open it paired: (\S+)/)![1]!, title)
    } finally {
      await unpacked(target, github, root, 'stop')
    }
  }),
  5 * minute,
)

describe('updating a real install', () => {
  test(
    "the previous build with add-ons and a used database updates to this build and stays on it",
    withSand(async target => {
      github.point('dev', previous.folder)
      await installed(target, 'dev', previous)
      const next = previous.id === current.id ? await laterBuild() : current
      const addons = wantedAddons.filter(id => previous.addons[id] && next.addons[id])
      expect(addons.length).toBeGreaterThan(0)
      const added = await sand(target, github, 'addons', 'install', ...addons)
      expect(added.code, added.output).toBe(0)
      for (const id of addons) expect((await addonStamp(target, id)).hash).toBe(previous.addons[id]!)
      const used = await useDatabase(target)

      github.point('dev', next.folder)
      const result = await update(target, next)
      const log = await target.log()

      expect(result.current).toStartWith(next.id)
      expectNoRollback(log)
      expect(result.health?.runtime).toBe('ready')
      expect(result.health?.web).toBe(true)
      expect(result.health?.failedPlugins).toEqual([])
      expect(result.state?.current?.id).toBe(next.id)
      const threads = await ask<{ thread: string }[]>(target, 'thread.list', {})
      expect(threads.map(row => row.thread)).toContain(used.thread)
      const agents = await ask<{ id: string }[]>(target, 'agent.list', {})
      expect(agents.map(agent => agent.id)).toContain(used.agent)
      for (const id of addons) expect((await addonStamp(target, id)).hash).toBe(next.addons[id]!)
    }),
    20 * minute,
  )

  test(
    'a thread in the middle of a step when a host-code update applies finishes the step, then carries on as the same turn on the new build',
    withSand(async target => {
      const gate = join(target.home, 'gate-open')
      await script(target, [[{ type: 'call', name: 'shell', input: { command: gateCommand(gate), silence_ms: 10 * minute } }]])
      const next = await laterBuild()
      github.point('dev', current.folder)
      await installed(target, 'dev', current)
      const sent = await ask<{ thread: string; turn: string }>(target, 'thread.start', { cwd: target.home, model: 'replay/m', title: 'Gate', prompt: 'Open the gate', origin: 'user', clientRequestId: crypto.randomUUID() })
      expect(await ask(target, 'thread.wait', { session: sent.thread, until: 'attention', timeoutMs: 1_000 })).toMatchObject({ turn: sent.turn, status: 'running' })

      github.point('dev', next.folder)
      await script(target, [[{ type: 'text', text: 'Carried on.' }]])
      const silence = watchSilence(target)
      const result = await update(target, next)
      const silentMs = await silence()
      console.log(`sand did not answer for ${(silentMs / 1000).toFixed(1)}s during the restart`)

      expect(result.current).toStartWith(next.id)
      expectNoRollback(await target.log())
      await Bun.write(gate, '')
      const ended = await ask<{ turn?: string; status: string; reply?: string }>(target, 'thread.wait', { session: sent.thread, until: 'end', timeoutMs: 25_000 }, minute)
      expect(ended).toMatchObject({ turn: sent.turn, status: 'completed', reply: 'Carried on.' })
    }),
    20 * minute,
  )

  test(
    'an installed add-on that no longer fits the core is turned off, and sand stays on the new build',
    withSand(async target => {
      github.point('dev', current.folder)
      await installed(target, 'dev', current)
      const added = await sand(target, github, 'addons', 'install', 'git')
      expect(added.code, added.output).toBe(0)
      await breakAddon(join(target.home, 'plugins', 'git'))
      const next = await laterCoreBuild()

      github.point('dev', next.folder, { without: ['git'] })
      const result = await update(target, next)
      const log = await target.log()

      expect(result.current).toStartWith(next.id)
      expectNoRollback(log)
      expect(result.health?.runtime).toBe('ready')
      expect(result.health?.failedPlugins).toEqual([])
      const fault = (await Bun.file(join(target.home, 'plugins', 'git', 'sand-addon-fault.json')).json()) as { error: string }
      expect(log).toContain(fault.error.split('\n')[0]!)
    }),
    20 * minute,
  )

  test(
    'a failed update does not go back to a build older than the database',
    withSand(async target => {
      github.point('dev', current.folder)
      await installed(target, 'dev', current)
      const broken = await coreBuild(current, join(work, 'broken'), breakCore)
      recordUpgrade(target, broken)

      github.point('dev', broken.folder)
      const result = await update(target, broken)
      const log = await target.log()

      expect(result.current).toStartWith(broken.id)
      expect(log).not.toContain('went back to the previous sand build')
      expect(log).toContain('older than your data')
      expect(JSON.stringify(result.state)).toContain('older than your data')
    }),
    20 * minute,
  )

  test(
    'damaged state files are set aside and the update goes through',
    withSand(async target => {
      github.point('dev', current.folder)
      await installed(target, 'dev', current)
      await useDatabase(target)
      const next = await laterBuild()
      for (const name of ['drafts.json', 'updates.json']) await damage(join(target.home, name))

      github.point('dev', next.folder)
      const result = await update(target, next)

      expect(result.current).toStartWith(next.id)
      expectNoRollback(await target.log())
      expect(result.health?.runtime).toBe('ready')
      expect(result.health?.failedPlugins).toEqual([])
      expect(await damagedCopies(target.home, 'drafts.json')).toHaveLength(1)
      expect(await damagedCopies(target.home, 'updates.json')).toHaveLength(1)
    }),
    20 * minute,
  )

  test(
    'the install script refuses a build older than the database unless told to',
    withSand(async target => {
      github.point('dev', current.folder)
      github.point('previous', previous.folder)
      await installed(target, 'dev', current)
      await sand(target, github, 'stop')

      const refused = await install(target, github, 'previous', previous)
      expect(refused.current).toStartWith(current.id)
      expect(refused.output).toContain('SAND_ALLOW_OLDER')

      const allowed = await install(target, github, 'previous', previous, { SAND_ALLOW_OLDER: '1' })
      expect(allowed.current, allowed.output).toStartWith(previous.id)
    }),
    20 * minute,
  )
})

const damage = async (file: string) => {
  if (!(await Bun.file(file).exists())) await Bun.write(file, '{}')
  await appendFile(file, 'x')
}

const recordUpgrade = (target: Sand, build: Build) => {
  const db = new Database(join(target.home, 'sand.db'))
  try {
    db.run('create table if not exists upgraded_by (id integer primary key check (id = 1), build text not null, time integer not null)')
    db.run('insert or replace into upgraded_by (id, build, time) values (1, ?, ?)', [build.id, build.time])
  } finally {
    db.close()
  }
}

const sourceFiles = async (folder: string): Promise<string[]> => {
  const found: string[] = []
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith('.ts') && !entry.parentPath.includes('node_modules')) found.push(join(entry.parentPath, entry.name))
  }
  return found
}

const breakAddon = async (folder: string) => {
  const stampFile = join(folder, 'sand-addon.json')
  await Bun.write(stampFile, JSON.stringify({ ...(await Bun.file(stampFile).json()), hash: 'an-older-build' }, null, 2))
  for (const file of await sourceFiles(folder)) {
    const text = await Bun.file(file).text()
    const contract = /from '(@sand\/[^']+\/contract)'/.exec(text)?.[1]
    if (!contract || !/^\s*(runtime|host)/m.test(await entryKinds(folder, file))) continue
    await Bun.write(file, `import { upgradeTestMissingExport } from '${contract}'\nupgradeTestMissingExport()\n${text}`)
    return
  }
  throw new Error(`no add-on entry in ${folder} imports a contract`)
}

const entryKinds = async (folder: string, file: string) => {
  const kinds: string[] = []
  for (const manifest of (await readdir(folder, { recursive: true })).filter(path => path.endsWith('package.json') && !path.includes('node_modules'))) {
    const { sand: places = {} } = await Bun.file(join(folder, manifest)).json()
    const root = join(folder, manifest, '..')
    for (const [kind, entry] of Object.entries(places)) if (typeof entry === 'string' && join(root, entry) === file) kinds.push(kind)
  }
  return kinds.join('\n')
}

const breakCore = async (root: string) => {
  await appendFile(join(root, 'plugins', 'host', 'daemon', 'src', 'host', 'settings.ts'), `\nexport const upgradeVariant = ${Date.now()}\n`)
  await appendFile(join(root, 'plugins', 'agent', 'keep-awake', 'src', 'index.ts'), "\nthrow new Error('keep-awake is broken on purpose for the update test')\n")
}
