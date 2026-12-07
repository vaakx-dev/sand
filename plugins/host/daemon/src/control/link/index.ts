import { identityOf } from '@sand/devices-contract'
import { createRpcLink, type Request, type WireEvent } from '@sand/host-hub/contract'
import type { DaemonLink, DaemonRequestOptions } from '../../contract'
import { ownIdentity } from './identity'
import { pcKeys } from './keys'
import { type DaemonSocket, openSocket } from './socket'
import { requestTicket } from './ticket'

const DEFAULT_TIMEOUT_MS = 15_000

export const openLink = async (home: string, url: string): Promise<DaemonLink> => {
  const keys = await pcKeys(home)
  const identity = await ownIdentity(url, keys)
  const ticket = await requestTicket(url, keys, identity.nonce)
  const { promise: closed, resolve: markClosed } = Promise.withResolvers<void>()
  let socket: DaemonSocket | undefined

  const rpc = createRpcLink({
    send: raw => socket!.send(raw),
    closedError: () => new Error('sand closed the connection'),
    timeoutError: id => new Error(`sand did not answer ${id} in time`),
  })

  const shut = () => {
    rpc.close()
    markClosed()
  }

  socket = await openSocket(url, ticket, {
    message: raw => rpc.receive(raw),
    closed: shut,
  })

  return {
    pc: identityOf(identity),
    call<I, O>(request: Request<I, O>, input: I, { timeout = DEFAULT_TIMEOUT_MS }: DaemonRequestOptions = {}) {
      return rpc.call(request, input, timeout)
    },
    on<P>(event: WireEvent<P>, listener: (payload: P) => void) {
      return rpc.on(event, listener)
    },
    closed: () => closed,
    close() {
      socket.close()
      shut()
    },
  }
}
