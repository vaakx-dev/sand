import type { Bundle } from '../bundle/build'
import { pickEncoding } from './encoding'
import { headers } from './headers'

const IMMUTABLE = 'public, max-age=31536000, immutable'

const assetResponse = async (request: Request, bundle: Bundle) => {
  const asset = bundle.assets.get(new URL(request.url).pathname)
  if (!asset) return new Response('not found', { status: 404, headers: headers('text/plain') })
  const encoding = pickEncoding(request.headers.get('accept-encoding'))
  const base = { ...headers(asset.type, IMMUTABLE), vary: 'accept-encoding' }
  if (!encoding) return new Response(asset.body, { headers: base })
  return new Response(await asset.encoded.read(encoding), { headers: { ...base, 'content-encoding': encoding } })
}

export { assetResponse }
