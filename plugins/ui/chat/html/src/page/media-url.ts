const SIGNED_MEDIA_PATH = /(^|[^A-Za-z0-9._:-])(\/media\/([a-f0-9]{64})\.\d+\.[A-Za-z0-9_-]+\/([A-Za-z0-9%._~-]+))/g

interface MediaUrlRef {
  path: string
  hash: string
  name: string
}

function decodeName(encoded: string): string {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded
  }
}

function mediaHashesIn(html: string): string[] {
  const hashes = new Set<string>()
  for (const match of html.matchAll(SIGNED_MEDIA_PATH)) {
    const hash = match[3]
    if (hash) hashes.add(hash)
  }
  return [...hashes]
}

function rewriteMediaUrls(html: string, map: (ref: MediaUrlRef) => string): string {
  return html.replace(SIGNED_MEDIA_PATH, (_, prefix: string, path: string, hash: string, encoded: string) => {
    const next = map({ path, hash, name: decodeName(encoded) })
    return `${prefix}${next}`
  })
}

export { mediaHashesIn, rewriteMediaUrls, type MediaUrlRef }
