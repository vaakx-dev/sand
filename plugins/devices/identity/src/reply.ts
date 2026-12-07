import type { IdentityReply, Signer, TicketBody } from '@sand/devices-contract'
import { isRecord } from '@sand/util'
import { deviceIdOf } from './keys'
import { identityProof, ticketProof } from './payloads'
import { verify } from './sign'

export interface ExpectedPc {
  id: string
  publicKey?: string
}

const textFields = ['id', 'name', 'platform', 'publicKey', 'nonce', 'signature'] as const

export const isIdentityReply = (value: unknown): value is IdentityReply => isRecord(value) && textFields.every(field => typeof value[field] === 'string')

const ownsId = (reply: IdentityReply) => {
  try {
    return deviceIdOf(reply.publicKey) === reply.id
  } catch {
    return false
  }
}

export const provesIdentity = async (reply: IdentityReply, clientNonce: string) =>
  ownsId(reply) && verify(identityProof(clientNonce, reply.nonce, reply.id), reply.signature, reply.publicKey)

const keyMatches = (reply: IdentityReply, expected: ExpectedPc) => expected.publicKey === undefined || reply.publicKey === expected.publicKey

export const provesPc = async (reply: IdentityReply, expected: ExpectedPc, clientNonce: string) =>
  reply.id === expected.id && keyMatches(reply, expected) && provesIdentity(reply, clientNonce)

export const signTicketBody = async (signer: Signer, pcId: string, nonce: string): Promise<TicketBody> => ({
  publicKey: signer.publicKey,
  nonce,
  signature: await signer.sign(ticketProof(nonce, pcId, signer.publicKey)),
})
