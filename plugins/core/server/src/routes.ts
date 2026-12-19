import { socketCallerOf } from '@sand/boot'
import { createTraffic, measureResponse, type Caller } from '@sand/host-hub/contract'
import type { Runtime } from '@sand/host-runtimes/contract'
import type { RouteHandler, RouteOptions } from './contract'

interface Route {
  handler: RouteHandler
  public?: boolean
}

const upgrade = (request: Request, server: Bun.Server<Caller>) => {
  const caller = socketCallerOf(new URL(request.url))
  if (!caller) return new Response('the socket has no caller', { status: 400 })
  return server.upgrade(request, { data: caller }) ? undefined : new Response('expected a websocket', { status: 400 })
}

export const createRoutes = (runtime: Runtime) => {
  const routes = new Map<string, Route>()
  const traffic = createTraffic('runtime.http')

  const route = (path: string, handler: RouteHandler, options?: RouteOptions) => {
    const entry = { handler, public: options?.public }
    routes.set(path, entry)
    return () => {
      if (routes.get(path) === entry) routes.delete(path)
    }
  }

  const under = (pathname: string) => {
    const folder = pathname.slice(0, pathname.indexOf('/', 1) + 1)
    return folder
  }

  const respond = (request: Request, server: Bun.Server<Caller>) => {
    const access = runtime.access(request)
    if (access === 'denied') return new Response('forbidden', { status: 403 })
    const url = new URL(request.url)
    if (url.pathname === '/ws') return access === 'client' ? upgrade(request, server) : new Response('unauthorized', { status: 401 })
    const template = routes.has(url.pathname) ? url.pathname : under(url.pathname)
    const found = routes.get(template)
    if (!found) return new Response('not found', { status: 404 })
    if (!found.public && access !== 'client') return new Response('unauthorized', { status: 401 })
    const measure = (reply: Response) => measureResponse(traffic, request.method, template, reply)
    const reply = found.handler(request, runtime.caller(request))
    return reply instanceof Promise ? reply.then(measure) : measure(reply)
  }

  return { route, respond }
}
