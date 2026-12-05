import { kit } from '@sand/ui-kit/contract'
import { whenSettled } from '@sand/reactive'
import { definePlugin } from 'drydock'
import { math } from '../contract'
import { typesetter } from './typeset'

export default definePlugin({
  name: 'math-view',
  description: 'Typesets LaTeX formulas with KaTeX for the markdown in the chat',
  inject: { kit },
  apply(ctx) {
    const styledRenderer = () => {
      const loading = import('./render')
      ctx.kit.style(ctx, loading.then(renderer => renderer.mathCss))
      return loading
    }
    const typeset = typesetter(styledRenderer)
    ctx.provide(math, typeset.math)
    ctx.effect(() => whenSettled(() => void typeset.load()))
  },
})
