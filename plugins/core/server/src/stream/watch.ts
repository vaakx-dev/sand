interface Watch {
  focus: string | undefined
  watched: Set<string>
}

export const createWatchers = <S>() => {
  const watches = new Map<S, Watch>()

  const watchOf = (socket: S) => {
    const watch = watches.get(socket) ?? { focus: undefined, watched: new Set() }
    watches.set(socket, watch)
    return watch
  }

  const focus = (socket: S, session: string | undefined) => {
    watchOf(socket).focus = session
  }

  const watch = (socket: S, sessions: string[]) => {
    watchOf(socket).watched = new Set(sessions)
  }

  const sees = (socket: S, session: string) => {
    const watch = watches.get(socket)
    if (!watch) return false
    return watch.focus === session || watch.watched.has(session)
  }

  const forget = (socket: S) => void watches.delete(socket)

  const focused = (session: string) => [...watches.values()].some(watch => watch.focus === session)

  return { focus, watch, sees, forget, focused }
}
