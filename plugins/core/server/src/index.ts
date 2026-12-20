import { sessions } from '@sand/chats/contract'
import { type Caller, type ClientMessage, createHandlers, hello, parseInput, type Request } from '@sand/host-hub/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { isRecord } from '@sand/util'
import { definePlugin } from 'drydock'
import { helloSafe, pageLeft, pagesChange, type Server, server as serverService, sessionOpen, sessionSince, uiFocus, uiWatch } from './contract'
import { inject } from './context'
import { createHello } from './requests/hello'
import { createRoutes } from './routes'
import { broadcastToWatchers, forwardEvents, type Emit, type Send } from './socket/forward'
import { createSockets, eventFrame, everyone, type Socket } from './socket/sockets'
import { createLiveTracker } from './stream/live'
import { createStream } from './stream/stream'
import { serveThreads } from './threads'

const idleTimeoutSecs = 120

export default definePlugin({
  name: 'server',
  inject,
  apply(ctx) {
    const routes = createRoutes(ctx.runtime)
    const handlers = createHandlers()
    const hellos = createHello(ctx)
    const live = createLiveTracker(ctx)
    const cold = new WeakMap<Socket, boolean>()

    const focus = async (socket: Socket, request: ClientMessage) => {
      const firstVisit = cold.get(socket)
      cold.set(socket, false)
      const { session } = await parseInput(uiFocus, request.input)
      await stream.focus(socket, session, firstVisit)
      return true
    }

    const watch = async (socket: Socket, request: ClientMessage) => {
      const { sessions } = await parseInput(uiWatch, request.input)
      stream.watch(socket, sessions)
      return true
    }

    const sockets = createSockets({
      leave(socket) {
        stream.forget(socket)
        ctx.emit(pageLeft, socket.data)
      },
      counted: pages => ctx.emit(pagesChange, pages),
      answer(socket, request) {
        if (request.type === hello.id) {
          const { input } = request
          cold.set(socket, !cold.has(socket) && isRecord(input) && input.since === null && !input.known && !input.tags)
        }
        if (request.type === sessionOpen.id || request.type === sessionSince.id) cold.set(socket, false)
        if (request.type === uiFocus.id) return focus(socket, request)
        if (request.type === uiWatch.id) return watch(socket, request)
        return handlers.answer(request.type, request.input, socket.data)
      },
      settle: session => stream.flush(session),
      malformed: error => ctx.report(error),
    })
    const stream = createStream(ctx, sockets.publish, live)
    const emit: Emit = (event, payload, to = everyone) => {
      sockets.publish(event.id, () => eventFrame(event.id, payload), to)
    }
    const send: Send = (event, payload, to = everyone, session) => {
      if (session !== undefined) stream.flush(session)
      emit(event, payload, to)
    }
    const listener = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: idleTimeoutSecs, websocket: sockets.websocket, fetch: routes.respond })
    ctx.effect(() => () => void listener.stop(true))

    forwardEvents(ctx, send, emit, stream.sees)
    ctx.effect(() => handlers.handle(hello, hellos.answer))
    ctx.effect(() => hellos.register(helloSafe, () => ctx.cli.safe))
    ctx.watch(sessions, found => found && serveThreads(ctx, found, handlers, stream))

    const ask = <I, O>(request: Request<I, O>, input: I, caller: Caller) => {
      const host = ctx.get(hostChannel)
      return host && caller.kind === 'agent' && !handlers.has(request.id) ? host.ask(request, input, caller) : handlers.ask(request, input, caller)
    }

    const server: Server = {
      route: routes.route,
      handle: handlers.handle,
      broadcast: broadcastToWatchers(send, stream.sees),
      hello: hellos.register,
      pages: sockets.pages,
      ask,
      tell: (caller, event, payload) => send(event, payload, socket => socket.data === caller),
    }
    ctx.provide(serverService, server)
    ctx.runtime.listening(`http://127.0.0.1:${listener.port}`)
    console.log(`runtime ${ctx.runtime.id} listening on 127.0.0.1:${listener.port}`)
  },
})
