import {
  addonCatalogAsset,
  androidAsset,
  type BuildStamp,
  bundleAsset,
  isStamp,
  parseReleaseManifest,
  releaseAsset,
  type ReleaseManifest,
  stampAsset,
} from '@sand/util/release'
import type { AndroidRelease, ReleaseInfo, UpdateChannel } from '../contract'
import { REPO, RepoApi, type ApiAsset, type ApiRelease } from './api'
import { EtagCache, GithubError, githubGet } from './request'

interface GithubRelease extends ReleaseInfo {
  build: BuildStamp
  bundleUrl: string
  bundleSize: number
  bundleSha256?: string
  catalogUrl?: string
}

interface PickedRelease {
  status: 'fresh' | 'not-modified'
  release: ApiRelease
}

const RELEASE_PREFIX = 'v'
const STAMP_TIMEOUT = 30_000

function manifestUrl(channel: UpdateChannel): string {
  if (channel === 'release') return `https://github.com/${REPO}/releases/latest/download/${releaseAsset}`
  return `https://github.com/${REPO}/releases/download/${channel}/${releaseAsset}`
}

function releaseDownloadUrl(tag: string, asset: string): string {
  return `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${asset}`
}

function releaseNotesUrl(tag: string): string {
  return `https://github.com/${REPO}/releases/tag/${encodeURIComponent(tag)}`
}

function releaseFromManifest(channel: UpdateChannel, manifest: ReleaseManifest): GithubRelease {
  const { tag, name, publishedAt, build, bundle, catalog, android } = manifest
  const assetTag = channel === 'release' ? tag : channel
  const androidInfo: AndroidRelease | undefined =
    android && build.committedAt
      ? {
          url: releaseDownloadUrl(assetTag, androidAsset),
          ...(android.sha256 && { sha256: android.sha256.toLowerCase() }),
          versionCode: Math.floor(build.committedAt / 1000),
        }
      : undefined
  return {
    channel,
    tag,
    name,
    publishedAt,
    notesUrl: releaseNotesUrl(assetTag),
    build,
    bundleUrl: releaseDownloadUrl(assetTag, bundleAsset),
    bundleSize: bundle.size,
    ...(bundle.sha256 && { bundleSha256: bundle.sha256.toLowerCase() }),
    ...(catalog && { catalogUrl: releaseDownloadUrl(assetTag, addonCatalogAsset) }),
    ...(androidInfo && { android: androidInfo }),
  }
}

function releaseToManifest(release: GithubRelease): ReleaseManifest {
  return {
    tag: release.tag,
    name: release.name,
    publishedAt: release.publishedAt,
    build: release.build,
    bundle: {
      size: release.bundleSize,
      ...(release.bundleSha256 && { sha256: release.bundleSha256 }),
    },
    ...(release.catalogUrl && { catalog: true }),
    ...(release.android && { android: { ...(release.android.sha256 && { sha256: release.android.sha256 }) } }),
  }
}

function published(release: ApiRelease) {
  return Date.parse(release.published_at ?? '') || 0
}

function newestTagged(releases: ApiRelease[]) {
  return releases
    .filter(release => !release.draft && published(release) && release.tag_name.startsWith(RELEASE_PREFIX))
    .sort((a, b) => published(b) - published(a))[0]
}

async function fetchStamp(url: string, tag: string): Promise<BuildStamp> {
  const stamp = await githubGet(url, STAMP_TIMEOUT, response => response.json())
  if (stamp === undefined) throw new GithubError(`${stampAsset} of ${tag} is gone from GitHub`)
  if (!isStamp(stamp)) throw new GithubError(`${stampAsset} of ${tag} is not a sand build stamp`)
  return stamp
}

function sha256(digest?: string | null) {
  return digest?.startsWith('sha256:') ? digest.slice(7).toLowerCase() : undefined
}

function androidRelease(apk: ApiAsset | undefined, { committedAt }: BuildStamp): AndroidRelease | undefined {
  return apk && committedAt ? { url: apk.browser_download_url, sha256: sha256(apk.digest), versionCode: Math.floor(committedAt / 1000) } : undefined
}

async function buildRelease(channel: UpdateChannel, release: ApiRelease): Promise<GithubRelease> {
  const tag = release.tag_name
  const bundle = release.assets.find(asset => asset.name === bundleAsset)
  const stamp = release.assets.find(asset => asset.name === stampAsset)
  const catalog = release.assets.find(asset => asset.name === addonCatalogAsset)
  const apk = release.assets.find(asset => asset.name === androidAsset)
  const missing = [bundle ? '' : bundleAsset, stamp ? '' : stampAsset].filter(Boolean)
  if (!bundle || !stamp) throw new GithubError(`${tag} on GitHub has no ${missing.join(' or ')} yet; it may still be uploading`)
  const build = await fetchStamp(stamp.browser_download_url, tag)
  const android = androidRelease(apk, build)
  return {
    channel,
    tag,
    name: release.name || tag,
    publishedAt: published(release),
    notesUrl: release.html_url,
    build,
    bundleUrl: bundle.browser_download_url,
    bundleSize: bundle.size,
    bundleSha256: sha256(bundle.digest),
    ...(catalog && { catalogUrl: catalog.browser_download_url }),
    ...(android && { android }),
  }
}

class ReleaseFinder {
  private readonly manifests = new EtagCache<unknown>()
  private readonly api = new RepoApi()
  private readonly releases = new Map<UpdateChannel, GithubRelease>()

  private async findStatic(channel: UpdateChannel): Promise<GithubRelease | undefined> {
    const response = await this.manifests.get(manifestUrl(channel), STAMP_TIMEOUT, res => res.json())
    if (response.status === 'not-found') return undefined
    if (response.status === 'not-modified') {
      const cached = this.releases.get(channel)
      if (cached) return cached
    }
    const manifest = parseReleaseManifest(response.value)
    if (!manifest) throw new GithubError(`${releaseAsset} of ${channel} is not a sand release manifest`)
    const built = releaseFromManifest(channel, manifest)
    this.releases.set(channel, built)
    return built
  }

  private async pick(channel: UpdateChannel): Promise<PickedRelease> {
    if (channel !== 'release') {
      const response = await this.api.tag(channel)
      if (response.status === 'not-found' || response.value.draft) {
        this.releases.delete(channel)
        throw new GithubError(`there is no ${channel} build of sand on GitHub yet`)
      }
      return { status: response.status, release: response.value }
    }
    const response = await this.api.releases()
    if (response.status === 'not-found') {
      this.releases.delete(channel)
      throw new GithubError(`GitHub has no repository ${REPO}`)
    }
    const release = newestTagged(response.value)
    if (!release) {
      this.releases.delete(channel)
      throw new GithubError(`there is no sand release on GitHub yet`)
    }
    return { status: response.status, release }
  }

  private async findFromApi(channel: UpdateChannel): Promise<GithubRelease> {
    const picked = await this.pick(channel)
    if (picked.status === 'not-modified') {
      const cached = this.releases.get(channel)
      if (cached) return cached
    }
    this.releases.delete(channel)
    const built = await buildRelease(channel, picked.release)
    this.releases.set(channel, built)
    return built
  }

  async find(channel: UpdateChannel): Promise<GithubRelease> {
    const staticRelease = await this.findStatic(channel)
    if (staticRelease) return staticRelease
    return this.findFromApi(channel)
  }
}

export { ReleaseFinder, releaseFromManifest, releaseToManifest, type GithubRelease }
