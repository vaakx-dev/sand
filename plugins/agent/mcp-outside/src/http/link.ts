import { type Caller, createRpcLink, type Hub, type HubSocket, type Request } from '@sand/host-hub/contract'
import { failure } from '@sand/orchestrator/contract'
import type { Use } from '../server'

const DEFAULT_TIMEOUT_MS = 30_000

const openLink = (hub: Hub, caller: Caller) => {
  const rpc = createRpcLink({
    send: raw => hub.message(socket, raw),
    closedError: () => failure('unavailable', 'sand closed the connection'),
    timeoutError: id => failure('unavailable', `sand did not answer ${id} in time`),
  })

  const shut = () => rpc.close()

  const socket: HubSocket = {
    send(data) {
      rpc.receive(data)
      return data.length
    },
    close: shut,
    terminate: shut,
  }
  hub.open(socket, caller)

  return {
    call: <I, O>(request: Request<I, O>, input: I, { timeout = DEFAULT_TIMEOUT_MS } = {}) => rpc.call(request, input, timeout),
    close() {
      hub.close(socket)
      shut()
    },
  }
}

export const hubUse =
  (hub: Hub, caller: Caller): Use =>
  async work => {
    const link = openLink(hub, caller)
    try {
      return await work(link.call)
    } finally {
      link.close()
    }
  }
