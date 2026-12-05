import { EtagCache, type CachedResponse } from './request'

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
const API_HEADERS = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }

function apiUrl(path: string) {
  return `https://api.github.com/repos/${REPO}${path}`
}

function readJson<T>(response: Response): Promise<T> {
  return response.json()
}

class RepoApi {
  private readonly tagReleases = new EtagCache<ApiRelease>()
  private readonly releaseLists = new EtagCache<ApiRelease[]>()

  tag(channel: string): Promise<CachedResponse<ApiRelease>> {
    return this.tagReleases.get(apiUrl(`/releases/tags/${channel}`), API_TIMEOUT, readJson, API_HEADERS)
  }

  releases(): Promise<CachedResponse<ApiRelease[]>> {
    return this.releaseLists.get(apiUrl('/releases?per_page=50'), API_TIMEOUT, readJson, API_HEADERS)
  }
}

export { REPO, RepoApi, type ApiAsset, type ApiRelease }
