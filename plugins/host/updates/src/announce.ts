import type { Peers } from '@sand/devices-contract'
import { updatesHeard, type UpdateChannel } from './contract'
import { releaseToManifest, type GithubRelease } from './github/release'

const timeout = 10_000

export const announcer = (peers: () => Peers | undefined) => (channel: UpdateChannel, release: GithubRelease) =>
  void peers()?.callEach(updatesHeard, { channel, build: release.build.id, release: releaseToManifest(release) }, { timeout })
