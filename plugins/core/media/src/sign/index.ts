import { errorMessage } from '@sand/util'
import { basename } from 'node:path'
import { mediaPath, type SignItem, type Signed } from '../contract'
import { localImage } from '../resolve'
import { isHash, type Store } from '../store'
import { extensionOf } from '../store/types'
import type { Tokens } from '@sand/util/host'

type CwdOf = (session?: string) => string | undefined

const encodeMediaName = (name: string) =>
  encodeURIComponent(name || 'media').replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

const decodeMediaName = (encoded: string) => {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded
  }
}

export const signedLink = (tokens: Tokens, hash: string, name?: string) => {
  const { token, expires } = tokens.issue(hash)
  return { url: `${mediaPath}${token}/${encodeMediaName(name ?? 'media')}`, expires }
}

export const verifySignedPath = (tokens: Tokens, urlPath: string): { hash: string; name: string } | undefined => {
  if (!urlPath.startsWith(mediaPath)) return undefined
  const rest = urlPath.slice(mediaPath.length)
  const slash = rest.indexOf('/')
  if (slash <= 0 || rest.includes('/', slash + 1) || rest.includes('?') || rest.includes('#')) return undefined
  const token = rest.slice(0, slash)
  const encodedName = rest.slice(slash + 1)
  if (!encodedName) return undefined
  const checked = tokens.verify(token)
  if (!checked || !isHash(checked.hash)) return undefined
  return { hash: checked.hash, name: decodeMediaName(encodedName) }
}

export const createSigner = (store: Store, tokens: Tokens, cwdOf: CwdOf) => {
  const link = (hash: string, name: string) => signedLink(tokens, hash, name)

  const local = async (src: string, session?: string): Promise<Signed> => {
    const image = await localImage(src, cwdOf(session))
    const media = await store.putAsync(await Bun.file(image.path).bytes(), image.mediaType)
    return { ...link(media.hash, basename(image.path)), media }
  }

  const stored = async (hash: string, mediaType: string, name?: string): Promise<Signed> => {
    if (!store.locate(hash)) return { error: 'This file is no longer stored on this PC' }
    return link(hash, name ?? `media.${extensionOf(mediaType)}`)
  }

  const signOne = (item: SignItem, session?: string) => ('src' in item ? local(item.src, session) : stored(item.hash, item.mediaType, item.name))

  return ({ session, items }: { session?: string; items: SignItem[] }) =>
    Promise.all(items.map(item => signOne(item, session).catch((error): Signed => ({ error: errorMessage(error) }))))
}
