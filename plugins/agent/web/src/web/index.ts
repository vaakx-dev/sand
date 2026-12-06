import { toolViews, transcript } from '@sand/transcript/contract'
import { definePlugin } from 'drydock'
import { webView } from './views'

export default definePlugin({
  name: 'web-views',
  description: 'Shows web search calls as a list of linked results and web fetch calls with the page title',
  apply(ctx) {
    ctx.watch(toolViews, views =>
      views ? ctx.watch(transcript, found => found?.tool('web', webView(views))) : undefined,
    )
  },
})
