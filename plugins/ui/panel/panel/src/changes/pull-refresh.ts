const REFRESH_MS = 2 * 60_000

function schedulePullRefresh(page: EventTarget & { visibilityState: DocumentVisibilityState }, refresh: () => void) {
  let due = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function sync() {
    clearTimeout(timer)
    if (page.visibilityState !== 'visible') return

    const now = Date.now()
    if (now >= due) {
      due = now + REFRESH_MS
      refresh()
    }
    timer = setTimeout(sync, due - now)
  }

  sync()
  page.addEventListener('visibilitychange', sync)
  return () => {
    page.removeEventListener('visibilitychange', sync)
    clearTimeout(timer)
  }
}

export { schedulePullRefresh }
