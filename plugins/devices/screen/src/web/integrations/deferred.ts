export const deferredView = (ctx: { report(error: unknown): void }, load: () => Promise<HTMLElement>) => {
  const host = document.createElement('span')
  host.style.display = 'contents'
  void load().then(
    view => host.replaceChildren(view),
    error => ctx.report(error),
  )
  return host
}
