import { expect, test } from 'bun:test'
import type { UpdateStore } from '@sand/boot/updates'
import type { BuildInfo, ReleaseManifest } from '@sand/util/release'
import type { UpdateChannel, UpdateState } from '../src/contract'
import { releaseFromManifest, type GithubRelease } from '../src/github/release'
import type { UpdaterDeps } from '../src/types'
import { createUpdater } from '../src/updater'

const CURRENT: BuildInfo = { id: 'aaa1111', time: 1_700_000_000_000 }

const MANIFEST: ReleaseManifest = {
  tag: 'dev',
  name: 'Dev bbb2222',
  publishedAt: 1_764_000_000_000,
  build: {
    id: 'bbb2222',
    time: 1_764_000_000_000,
    commit: 'bbb2222',
    committedAt: 1_764_000_000_000,
    hash: 'bbb2222',
    modules: 'm',
    links: {},
    bun: '1.3.0',
  },
  bundle: { size: 2048, sha256: 'c'.repeat(64) },
  catalog: true,
}

function fakeStore(initial: UpdateChannel = 'dev'): UpdateStore {
  let channel = initial
  return {
    channel: () => channel,
    setChannel: async next => {
      channel = next
    },
    hidden: () => false,
    hide: async () => {},
    dismissed: () => false,
    dismiss: async () => {},
  }
}

function harness(findImpl?: (channel: UpdateChannel) => Promise<GithubRelease>) {
  let findCalls = 0
  const announced: { channel: UpdateChannel; release: GithubRelease }[] = []
  const states: UpdateState[] = []
  const home = '/tmp/sand-test-home'
  const root = `${home}/app/${CURRENT.id}`
  const deps: UpdaterDeps = {
    home,
    hostRoot: root,
    app: { root: () => root, main: () => `${root}/main.ts`, use: () => {} },
    runtimes: { swap: async () => true, live: () => [] },
    current: async () => CURRENT,
    find: async channel => {
      findCalls++
      if (findImpl) return findImpl(channel)
      return releaseFromManifest(channel, MANIFEST)
    },
    download: async () => new Uint8Array(),
    prepare: async () => {
      throw new Error('unused')
    },
    checkLoads: async () => {},
    addons: () => undefined,
    notices: { read: async () => [], clearUpdate: async () => {}, setAside: async () => [] },
    upgrade: () => undefined,
    hostChanged: async () => false,
    switchTo: async () => {},
    refreshShim: async () => {},
    health: async () => ({ ok: true }),
    cleanup: async () => {},
    restart: () => {},
    changed: state => states.push(state),
    announce: (channel, release) => announced.push({ channel, release }),
  }
  const updater = createUpdater(deps, fakeStore('dev'))
  return { updater, findCalls: () => findCalls, announced, states }
}

test.each(['dev', 'nightly', 'release'] as const)('apply joins an in-flight %s check and never installs a replacement without approval', async channel => {
  const next = { ...MANIFEST, name: 'Next', build: { ...MANIFEST.build, id: 'ccc3333', time: MANIFEST.build.time + 1 } }
  let manifest = MANIFEST
  const { updater, states } = harness(async channel => releaseFromManifest(channel, manifest))
  await updater.setChannel(channel)
  manifest = next
  const checking = updater.check()
  await expect(updater.apply(MANIFEST.build.id)).rejects.toThrow('Next (build ccc3333)')
  await checking
  expect(states.some(state => state.phase === 'downloading')).toBe(false)
  expect((await updater.apply(next.build.id)).phase).toBe('downloading')
})

test('a failed lookup reports the real failure rather than claiming the requested build moved', async () => {
  const { updater } = harness(async () => {
    throw new Error('GitHub did not answer')
  })
  await expect(updater.apply(MANIFEST.build.id)).rejects.toThrow('GitHub did not answer')
})

test('heard with a release manifest adopts the release without triggering a duplicate remote fetch or re-announcing', async () => {
  const { updater, findCalls, announced, states } = harness()
  await updater.check()
  const olderManifest: ReleaseManifest = { ...MANIFEST, build: { ...MANIFEST.build, id: 'aaa1111', time: CURRENT.time } }
  const newerManifest: ReleaseManifest = { ...MANIFEST, name: 'Dev ccc3333', build: { ...MANIFEST.build, id: 'ccc3333', time: MANIFEST.build.time + 10_000 } }

  expect(findCalls()).toBe(1)
  expect(announced).toHaveLength(1)

  const adopted = updater.heard('dev', newerManifest.build.id, newerManifest)

  expect(findCalls()).toBe(1)
  expect(announced).toHaveLength(1)
  expect(adopted.latest?.build.id).toBe('ccc3333')
  expect(adopted.available).toBe(true)
  expect(states.at(-1)?.latest?.build.id).toBe('ccc3333')

  updater.heard('dev', olderManifest.build.id, olderManifest)
  updater.heard('release', 'ddd4444', { ...newerManifest, tag: 'v2.0.0', build: { ...newerManifest.build, id: 'ddd4444', time: newerManifest.build.time + 20_000 } })

  expect(updater.state().latest?.build.id).toBe('ccc3333')
  expect(findCalls()).toBe(1)
})

test('heard without a release manifest still falls back to checking remotely for legacy peers', async () => {
  const { updater, findCalls } = harness()

  updater.heard('dev', MANIFEST.build.id)
  await Bun.sleep(10)

  expect(findCalls()).toBe(1)
  expect(updater.state().latest?.build.id).toBe(MANIFEST.build.id)
})

test('apply restarts immediately via detached-drain without waiting on active sessions and bumps reloadEpoch', async () => {
  const phases: string[] = []
  let bumped = 0
  let restarted = 0
  const home = '/tmp/sand-installed-home'
  const root = `${home}/app/aaa1111`
  const deps: UpdaterDeps = {
    home,
    hostRoot: root,
    app: { root: () => root, main: () => `${root}/main.ts`, use: () => {} },
    runtimes: {
      swap: async () => true,
      live: () => [
        {
          id: 'rt-1',
          pid: 1234,
          url: 'http://127.0.0.1:9999',
          secret: 's',
          state: 'ready',
          activity: { sessions: ['active-session-1', 'active-session-2'] },
          failed: [],
        },
      ],
    },
    current: async () => CURRENT,
    find: async channel => releaseFromManifest(channel, MANIFEST),
    download: async () => new Uint8Array([1, 2, 3]),
    prepare: async () => ({ root: `${home}/app/bbb2222`, build: MANIFEST.build, bun: Bun.version, bunPath: process.execPath }),
    checkLoads: async () => {},
    addons: () => undefined,
    notices: { read: async () => [], clearUpdate: async () => {}, setAside: async () => [] },
    upgrade: () => undefined,
    hostChanged: async () => true,
    switchTo: async () => {},
    refreshShim: async () => {},
    health: async () => ({ ok: true }),
    cleanup: async () => {},
    bumpReloadEpoch: async () => {
      bumped++
    },
    restart: () => {
      restarted++
    },
    changed: state => phases.push(state.phase),
    announce: () => {},
  }

  const updater = createUpdater(deps, fakeStore('dev'))
  await updater.check()
  const startedAt = Date.now()
  await updater.apply(MANIFEST.build.id)

  const deadline = Date.now() + 2_000
  while (restarted === 0 && Date.now() < deadline) await Bun.sleep(20)

  expect(restarted).toBe(1)
  expect(bumped).toBe(1)
  expect(Date.now() - startedAt).toBeLessThan(2_000)
  expect(phases).toContain('restarting')
  expect(phases).not.toContain('waiting')
})
