import type { Context, Dispose } from 'drydock'

const sheet = (ctx: Context, css: string) => {
  const tag = document.createElement('style')
  tag.dataset.plugin = ctx.scope.name
  tag.textContent = css
  document.head.append(tag)
  return () => tag.remove()
}

const sheetWhenLoaded = (ctx: Context, css: Promise<string>) => {
  let unmount: Dispose | undefined
  let removed = false
  const show = (loaded: string) => {
    if (!removed) unmount = sheet(ctx, loaded)
  }
  void css.then(show, () => undefined)
  return () => {
    removed = true
    unmount?.()
  }
}

export const style = (ctx: Context, css: string | Promise<string>) => ctx.effect(() => (typeof css === 'string' ? sheet(ctx, css) : sheetWhenLoaded(ctx, css)))
