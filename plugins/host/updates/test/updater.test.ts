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
  const deps: UpdaterDeps = {
    home: '/tmp/sand-test-home',
    hostRoot: '/tmp/sand-src',
    app: { root: () => '/tmp/sand-src', main: () => '/tmp/sand-src/main.ts', use: () => {} },
    runtimes: { swap: async () => true, live: () => [], retire: async () => {} },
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
