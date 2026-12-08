import { createGitHubRateLimiter, GITHUB_API_HEADERS } from '@sand/util/github'
import { EtagCache, limitErrorAt, type CachedResponse } from './request'

interface ApiAsset {
  name: string
  browser_download_url: string
  size: number
  digest?: string | null
}

interface ApiRelease {
  tag_name: string
  name: string | null
  draft: boolean
  published_at: string | null
  html_url: string
  assets: ApiAsset[]
}

const REPO = 'vaakx-dev/sand'
const API_TIMEOUT = 20_000

function apiUrl(path: string) {
  return `https://api.github.com/repos/${REPO}${path}`
}

function readJson<T>(response: Response): Promise<T> {
  return response.json()
}

class RepoApi {
  private readonly limiter = createGitHubRateLimiter(limitErrorAt)
  private readonly tagReleases = new EtagCache<ApiRelease>(this.limiter)
  private readonly releaseLists = new EtagCache<ApiRelease[]>(this.limiter)

  tag(channel: string): Promise<CachedResponse<ApiRelease>> {
    return this.tagReleases.get(apiUrl(`/releases/tags/${channel}`), API_TIMEOUT, readJson, GITHUB_API_HEADERS)
  }

  releases(): Promise<CachedResponse<ApiRelease[]>> {
    return this.releaseLists.get(apiUrl('/releases?per_page=50'), API_TIMEOUT, readJson, GITHUB_API_HEADERS)
  }
}

export { REPO, RepoApi, type ApiAsset, type ApiRelease }
