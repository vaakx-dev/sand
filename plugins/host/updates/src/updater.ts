import { isInstalled } from '@sand/boot'
import { stampBuild } from '@sand/boot/build'
import type { UpdateStore } from '@sand/boot/updates'
import { errorMessage } from '@sand/util'
import type { BuildInfo, ReleaseManifest } from '@sand/util/release'
import type { HomeNotice, UpdateChannel, UpdatePhase, UpdateState } from './contract'
import { releaseFromManifest, type GithubRelease } from './github/release'
import { cancelled, createInstaller, runningWork } from './install/run'
import { RESETS, UPDATE } from './notices'
import { isNewer, releaseInfo } from './offer'
import { scheduleChecks } from './schedule'
import type { Updater, UpdaterDeps } from './types'

const staleAfter = 10 * 60_000
const busyPhases: UpdatePhase[] = ['downloading', 'installing', 'switching', 'waiting', 'restarting']
const sourceFolder = 'this PC runs sand from a source folder; it does not update itself'

export const createUpdater = (deps: UpdaterDeps, store: UpdateStore): Updater => {
  const installed = isInstalled(deps.app.root(), deps.home)
  let current: BuildInfo | undefined
  let latest: GithubRelease | undefined
  let phase: UpdatePhase = 'idle'
  let error: string | undefined
  let checkError: string | undefined
  let checkedAt: number | undefined
  let checking: Promise<void> | undefined
  let epoch = 0
  let claiming = false
  let sent = ''
  let stopSchedule: (() => void) | undefined
  let notices: HomeNotice[] = []

  const available = () => !!latest && !!current && isNewer(latest.build, current)

  const snapshot = (): UpdateState => ({
    installed,
    channel: store.channel(),
    current,
    latest: latest && releaseInfo(latest),
    available: available(),
    later: !!latest && store.hidden(latest.build.id),
    checking: !!checking,
    checkedAt,
    checkError,
    phase,
    error,
    notices,
    running: runningWork(deps),
  })

  const commit = () => {
    const state = snapshot()
    const text = JSON.stringify(state)
    if (text !== sent) {
      sent = text
      deps.changed(state)
    }
    return state
  }

  const busy = () => busyPhases.includes(phase)

  const readNotices = async () => {
    notices = await deps.notices.read(store.dismissed)
    return commit()
  }

  const dismiss = async (id: string) => {
    if (id === UPDATE) await deps.notices.clearUpdate()
    if (id === RESETS) for (const copy of await deps.notices.setAside()) await store.dismiss(copy)
    return readNotices()
  }

  const settle = (next: UpdatePhase, message?: string) => {
    phase = next
    error = message
    commit()
  }

  const installer = createInstaller(deps, {
    step(next, ticket) {
      if (ticket !== epoch) throw cancelled
      settle(next)
    },
    live: ticket => ticket === epoch,
    fail: message => settle('failed', message),
    done(build) {
      current = build
      void deps.notices.clearUpdate().then(readNotices)
      settle('idle')
    },
  })

  const runCheck = async () => {
    const channel = store.channel()
    try {
      current = await deps.current().catch(() => current)
      const release = await deps.find(channel)
      if (channel !== store.channel()) return
      checkError = undefined
      if (busy()) return
      const found = latest?.build.id !== release.build.id
      if (phase === 'failed' && found) settle('idle')
      latest = release
      if (found) deps.announce(channel, release)
    } catch (failure) {
      if (channel !== store.channel()) return
      checkError = errorMessage(failure)
      console.error(`sand could not check for updates: ${checkError}`)
    } finally {
      if (channel === store.channel()) checkedAt = Date.now()
    }
  }

  const check = (): Promise<UpdateState> => {
    if (!checking) {
      checking = runCheck().finally(() => {
        checking = undefined
      })
      commit()
    }
    return checking.then(readNotices)
  }

  const setChannel = async (channel: UpdateChannel) => {
    if (channel === store.channel()) return check()
    if (busy() || claiming) throw new Error('sand is updating; change the channel when it is done')
    await store.setChannel(channel)
    latest = undefined
    checkError = undefined
    checkedAt = undefined
    if (phase === 'failed') settle('idle')
    commit()
    await checking
    return check()
  }

  const begin = (release: GithubRelease, force: boolean) => {
    const ticket = ++epoch
    settle('downloading')
    void installer.install(release, ticket, force)
  }

  const claim = async <T>(run: () => Promise<T>) => {
    claiming = true
    try {
      return await run()
    } finally {
      claiming = false
    }
  }

  const stale = () => !checkedAt || Date.now() - checkedAt > staleAfter

  const apply = async (build: string) => {
    if (!installed) throw new Error(sourceFolder)
    if (busy() || claiming) return snapshot()
    return claim(async () => {
      if (checking || checkError || phase === 'failed' || latest?.build.id !== build || stale()) await check()
      if (checkError) throw new Error(checkError)
      const release = latest
      if (!release) throw new Error('No update is available on this channel')
      if (release.build.id !== build) throw new Error(`This PC found ${release.name} (build ${release.build.id}) on ${release.channel} instead. Review the latest update.`)
      if (release.build.id === current?.id) throw new Error('this PC already runs that build')
      if (busy()) return snapshot()
      begin(release, false)
      return snapshot()
    })
  }

  const repair = async () => {
    if (!installed) throw new Error('this PC runs sand from a source folder; it cannot repair itself')
    if (busy() || claiming) throw new Error('sand is already updating')
    return claim(async () => {
      const release = await deps.find(store.channel())
      if (busy()) throw new Error('sand is already updating')
      latest = release
      checkedAt = Date.now()
      begin(release, true)
      return { ...snapshot(), target: stampBuild(release.build) }
    })
  }

  const heard = (channel: UpdateChannel, build: string, manifest?: ReleaseManifest) => {
    if (channel !== store.channel()) return snapshot()
    if (manifest) {
      if (busy()) return snapshot()
      if (manifest.build.id === current?.id || manifest.build.id === latest?.build.id) return snapshot()
      if (latest && manifest.build.time <= latest.build.time) return snapshot()
      if (phase === 'failed') settle('idle')
      latest = releaseFromManifest(channel, manifest)
      checkError = undefined
      checkedAt = Date.now()
      return commit()
    }
    if (latest?.build.id !== build && build !== current?.id) void check()
    return snapshot()
  }

  const later = async () => {
    if (latest) await store.hide(latest.build.id)
    await deps.notices.clearUpdate()
    await readNotices()
    if (phase === 'failed') settle('idle')
    return commit()
  }

  return {
    state: snapshot,
    refresh: readNotices,
    dismiss,
    check,
    later,
    setChannel,
    apply,
    heard,
    repair,
    start() {
      if (stopSchedule) return
      void readNotices()
      void deps
        .current()
        .then(build => {
          current ??= build
          commit()
        })
        .catch(() => {})
      const cleanup = installed ? () => void installer.cleanup([deps.app.root(), deps.hostRoot]) : undefined
      stopSchedule = scheduleChecks(() => void check(), cleanup)
    },
    stop() {
      epoch++
      stopSchedule?.()
      stopSchedule = undefined
    },
  }
}
