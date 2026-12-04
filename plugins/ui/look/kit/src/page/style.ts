import { el, mount } from '@vaakx-dev/vrui'
import type { Context, Dispose } from 'drydock'

const sheet = (ctx: Context, css: string) => mount(document.head, el('style', { 'data-plugin': ctx.scope.name }, css))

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
