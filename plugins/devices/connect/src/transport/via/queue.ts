const MAX_IN_FLIGHT = 64

export const sendQueue = (limit = MAX_IN_FLIGHT) => {
  const pending: (() => Promise<void>)[] = []
  let inFlight = 0
  let closing: (() => Promise<void>) | undefined
  let cancelled = false

  const drain = () => {
    if (cancelled) return
    while (inFlight < limit && pending.length > 0) {
      const work = pending.shift()!
      inFlight++
      void work().finally(() => {
        inFlight--
        drain()
      })
    }
    if (inFlight === 0 && pending.length === 0 && closing) {
      const finish = closing
      closing = undefined
      void finish()
    }
  }

  return {
    push(work: () => Promise<void>) {
      if (cancelled || closing) return
      pending.push(work)
      drain()
    },
    close(work: () => Promise<void>) {
      if (cancelled || closing) return
      closing = work
      drain()
    },
    cancel() {
      cancelled = true
      pending.length = 0
      closing = undefined
    },
  }
}
