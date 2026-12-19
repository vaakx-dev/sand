import { connectionLog, createTraffic, measureResponse } from '@sand/host-hub/contract'
import { textReply } from '@sand/util/host'
import type { RouteCaller } from '../contract'
import { sourceOf } from '../listener/reach'
import type { Proxy } from '../proxy'
import { preflight, withCors } from './cors'
import type { Peer, Reply } from './peer'
import type { HttpRegistry } from './registry'
import type { Route } from './routes'

interface ResponderOptions {
  routes: Map<string, Route>
  registry: Pick<HttpRegistry, 'get'>
  caller(request: Request): RouteCaller | undefined
  proxy: Proxy
}

type Allowed = Pick<Route, 'method'>

const allows = (route: Allowed, method: string) => method === route.method || (route.method === 'GET' && method === 'HEAD')

const notAllowed = (routes: Allowed[]) => textReply('method not allowed', 405, { allow: [...routes.map(route => route.method), 'OPTIONS'].join(', ') })

const refused = () => {
  connectionLog('gateway.auth.rejected', { reason: 'public-network' })
  return textReply('sand only answers devices on your own networks', 403)
}

const failed = () => {
  connectionLog('gateway.request.failed')
  return textReply('sand could not answer this request', 500)
}

export const createResponder = ({ routes, registry, caller, proxy }: ResponderOptions) => {
  const traffic = createTraffic('gateway.http')
  const respond = (request: Request, peer: Peer, routeInfo: { template: string }): Reply => {
    const source = sourceOf(request, peer.address)
    if (source.reach === 'public') return refused()
    if (request.method === 'OPTIONS') return preflight()
    const url = new URL(request.url)
    const route = routes.get(url.pathname)
    if (route) {
      routeInfo.template = url.pathname
      return allows(route, request.method) ? route.handle(request, { ...peer, source }) : notAllowed([route])
    }
    const registered = registry.get(url.pathname)
    if (!registered) {
      routeInfo.template = 'runtime'
      return proxy(request, caller(request))
    }
    routeInfo.template = registered[0]!.template
    const match = registered.find(candidate => allows(candidate, request.method))
    if (!match) return notAllowed(registered)
    return match.handle({ request, url, caller: caller(request), ...source })
  }

  return (request: Request, peer: Peer): Reply => {
    const routeInfo = { template: 'unmatched' }
    const finish = (reply?: Response) => reply && measureResponse(traffic, request.method, routeInfo.template, withCors(reply))
    try {
      const reply = respond(request, peer, routeInfo)
      return reply instanceof Promise ? reply.catch(failed).then(finish) : finish(reply)
    } catch {
      return finish(failed())
    }
  }
}

export type Respond = ReturnType<typeof createResponder>
