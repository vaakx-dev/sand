import { type IdentityReply, identityPath } from '@sand/devices-contract'
import { isIdentityReply, newNonce, provesPc } from '@sand/devices-identity'
import type { PcKeys } from '@sand/devices-identity/pc'
import { trimSlash } from '@sand/util'

const IDENTITY_TIMEOUT_MS = 3000

export const ownIdentity = async (url: string, keys: PcKeys): Promise<IdentityReply> => {
  const nonce = newNonce()
  const response = await fetch(`${trimSlash(url)}${identityPath(nonce)}`, {
    signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`sand at ${url} answered ${response.status}`)
  const reply: unknown = await response.json()
  if (!isIdentityReply(reply) || !(await provesPc(reply, keys, nonce))) throw new Error(`the sand at ${url} is not this PC's sand`)
  return reply
}
