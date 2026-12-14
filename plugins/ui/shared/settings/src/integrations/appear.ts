export const whenFound = (root: HTMLElement, selector: string, found: (node: Element) => void, waitMs: number) => {
  const present = root.querySelector(selector)
  if (present) {
    found(present)
    return () => {}
  }
  let stopped = false
  const observer = new MutationObserver(() => {
    const appeared = root.querySelector(selector)
    if (!appeared) return
    stop()
    found(appeared)
  })
  const timer = setTimeout(() => stop(), waitMs)
  const stop = () => {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    observer.disconnect()
  }
  observer.observe(root, { childList: true, subtree: true })
  return stop
}
