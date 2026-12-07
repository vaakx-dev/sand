import { devicePaths, isTicketGrant, isTicketRefusal } from '@sand/devices-contract'
import { signerOf, signTicketBody } from '@sand/devices-identity'
import type { PcKeys } from '@sand/devices-identity/pc'
import { trimSlash } from '@sand/util'

const TICKET_TIMEOUT_MS = 5000
const REFUSED_KEY = "sand refused this PC's key"

const refusals = new Map<string, string>([
  ['removed', 'sand refused this PC: it was removed from your PCs'],
  ['unknown', REFUSED_KEY],
  ['nonce', 'sand refused the sign-in it had just offered; try again'],
])

const refusalOf = (value: unknown) => (isTicketRefusal(value) && refusals.get(value.reason)) || REFUSED_KEY

export const requestTicket = async (url: string, keys: PcKeys, nonce: string) => {
  const body = await signTicketBody(signerOf(keys), keys.id, nonce)
  const response = await fetch(`${trimSlash(url)}${devicePaths.ticket}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TICKET_TIMEOUT_MS),
  })
  const reply: unknown = await response.json().catch(() => undefined)
  if (response.status === 401) throw new Error(refusalOf(reply))
  if (!response.ok || !isTicketGrant(reply)) throw new Error(`sand gave this PC no ticket (HTTP ${response.status})`)
  return reply.ticket
}
