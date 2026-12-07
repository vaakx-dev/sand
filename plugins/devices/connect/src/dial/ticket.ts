import { devicePaths, isTicketGrant, isTicketRefusal } from '@sand/devices-contract'
import { signTicketBody } from '@sand/devices-identity'
import { AccessRefused } from '../errors/access-refused'
import { probeTimeout } from '../timing'
import type { DialContext } from './context'
import type { PassedProbe } from './probe'

const bodyOf = (response: Response): Promise<unknown> => response.json().catch(() => undefined)

export const requestTicket = async ({ route, identity, nonce }: PassedProbe, { signer, transportOf }: DialContext, signal: AbortSignal) => {
  const body = await signTicketBody(signer, identity.id, nonce)
  const response = await transportOf(route).fetch(devicePaths.ticket, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeout: probeTimeout(route),
    signal,
  })
  const reply = await bodyOf(response)
  if (response.status === 401 && isTicketRefusal(reply)) throw new AccessRefused(reply)
  if (!response.ok) throw new Error(`${devicePaths.ticket} answered ${response.status}`)
  if (!isTicketGrant(reply)) throw new Error(`${devicePaths.ticket} didn't answer with a ticket`)
  return reply
}
