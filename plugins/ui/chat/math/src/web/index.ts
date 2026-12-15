import { owned, whenSettled } from '@sand/reactive'
import { kit } from '@sand/ui-kit/contract'
import { definePlugin } from 'drydock'
import { math } from '../contract'
import { typesetter } from './typeset'

export default definePlugin({
  name: 'math-view',
  description: 'Typesets LaTeX formulas with KaTeX for the markdown in the chat',
  inject: { kit },
  apply(ctx) {
    const mounted = performance.now()
    const styledRenderer = async () => {
      if (!navigator.userActivation?.hasBeenActive) {
        await owned(ctx, () => new Promise<void>(resolve => whenSettled(resolve, mounted)))
      }
      const loading = import('./render').catch(error => {
        ctx.report(error)
        throw error
      })
      ctx.kit.style(ctx, loading.then(renderer => renderer.mathCss))
      return loading
    }
    ctx.provide(math, typesetter(styledRenderer))
  },
})
