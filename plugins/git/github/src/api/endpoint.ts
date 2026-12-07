import { GITHUB_API_HEADERS } from '@sand/util/github'

export const githubHost = 'github.com'
export const apiUrl = 'https://api.github.com'

export const apiHeaders = (token: string): Record<string, string> => ({
  authorization: `Bearer ${token}`,
  ...GITHUB_API_HEADERS,
})
