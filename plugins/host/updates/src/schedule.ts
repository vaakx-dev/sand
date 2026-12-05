const FIRST_CHECK = 20_000
const CLEANUP_AFTER = 60_000
const MINUTE = 60_000
const CHECK_EVERY = 30 * MINUTE

function scheduleChecks(check: () => void, cleanup?: () => void) {
  let last = 0
  const due = () => {
    if (Date.now() - last < CHECK_EVERY) return
    last = Date.now()
    check()
  }
  const first = setTimeout(due, FIRST_CHECK)
  const ticks = setInterval(due, MINUTE)
  const later = cleanup ? setTimeout(cleanup, CLEANUP_AFTER) : undefined
  return () => {
    clearTimeout(first)
    clearInterval(ticks)
    clearTimeout(later)
  }
}

export { scheduleChecks }
