import { type AndroidApp, appReplySchema, appStartOf, type PcConnection, type WakeSource } from '@sand/devices-contract'
import { pageZod } from '@sand/host-hub/contract'
import { joinDisposers, lazy } from '@sand/util'
import { listen } from '@vaakx-dev/vrui'

interface AppPort extends EventTarget {
  postMessage(message: string): void
}

declare global {
  interface Window {
    sandApp?: AppPort
    sandAppStart?: unknown
    sandAppBack?: () => boolean
  }
}

const replyOf = async (data: unknown) => {
  if (typeof data !== 'string') return undefined
  const replies = appReplySchema(await pageZod())
  try {
    return replies.safeParse(JSON.parse(data)).data
  } catch {
    return undefined
  }
}

const appOver = (port: AppPort, start: Pick<AndroidApp, 'routes' | 'versionCode'>): AndroidApp => ({
  ...start,
  send: message => port.postMessage(JSON.stringify(message)),
  on: listener =>
    listen<MessageEvent<unknown>>(port, 'message', async event => {
      const reply = await replyOf(event.data)
      if (reply) listener(reply)
    }),
  onBack: close => {
    window.sandAppBack = close
    return () => {
      if (window.sandAppBack === close) delete window.sandAppBack
    }
  },
})

export const thisApp = lazy((): AndroidApp | undefined => {
  const start = appStartOf(window.sandAppStart)
  return window.sandApp && start ? appOver(window.sandApp, start) : undefined
})

export const appProxyOrigin = () => (thisApp() ? location.origin : undefined)

const reachableUrls = (connection: PcConnection) => {
  const status = connection.status()
  const connected = status.phase === 'connected' ? [status.route.url] : []
  const usable = connection.diagnosis().routes.filter(entry => entry.usable).map(entry => entry.route.url)
  return [...new Set([...connected, ...usable])].filter(url => url !== undefined)
}

const routeReporter = (app: AndroidApp) => {
  let told = ''
  return (connection: PcConnection) => {
    const routes = reachableUrls(connection)
    const json = JSON.stringify(routes)
    if (!routes.length || json === told) return
    told = json
    app.send({ kind: 'routes', routes })
  }
}

const noReporter = () => {}

export const appRouteReporter = (): ((connection: PcConnection) => void) => {
  const app = thisApp()
  return app ? routeReporter(app) : noReporter
}

export const withAppNetwork = (source: WakeSource): WakeSource => {
  const app = thisApp()
  if (!app) return source
  return {
    online: source.online,
    onWake: listener => joinDisposers(source.onWake(listener), app.on(reply => reply.kind === 'network' && listener('network'))),
  }
}
