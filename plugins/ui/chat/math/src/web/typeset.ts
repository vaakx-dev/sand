import type { MathRenderer, Typeset } from '../contract'
import { frame } from './integrations/frame'

type Renderer = typeof import('./render')

type Render = Renderer['render']

const KEPT = 500

const typesetter = (load: () => Promise<Renderer>): MathRenderer => {
  const rendered = new Map<string, Typeset>()
  let renderer: Renderer | undefined
  let loading: Promise<Renderer> | undefined

  const loadRenderer = () => (loading ??= load().then(module => (renderer = module)))

  const remember = (key: string, result: Typeset) => {
    rendered.delete(key)
    rendered.set(key, result)
    for (const old of rendered.keys()) {
      if (rendered.size <= KEPT) break
      rendered.delete(old)
    }
  }

  const typesetWith = (draw: Render, tex: string, displayMode: boolean): Typeset => {
    const key = `${displayMode ? 'display' : 'inline'}:${tex}`
    const result = rendered.get(key) ?? draw(tex, displayMode)
    remember(key, result)
    return result instanceof Node ? result.cloneNode(true) : result
  }

  const typesetLater = (tex: string, displayMode: boolean) => {
    const placeholder = frame(displayMode)
    void loadRenderer().then(
      loaded => loaded.renderInto(placeholder, tex, displayMode),
      () => {
        loading = undefined
        placeholder.textContent = tex
      },
    )
    return placeholder
  }

  const typeset = (tex: string, displayMode: boolean): Typeset => (renderer ? typesetWith(renderer.render, tex, displayMode) : typesetLater(tex, displayMode))

  return {
    inline: tex => typeset(tex, false),
    display: tex => typeset(tex, true),
  }
}

export { typesetter }
