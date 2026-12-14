import { sandConfig } from '@sand/config/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import { group, webTools } from './tool'

const schema = z.object({
  exa_api_key: z.string().optional(),
})

export default definePlugin({
  name: 'web',
  description: 'web tool: search the web (Exa, then DuckDuckGo) and fetch pages as markdown',
  inject: { tools, sandConfig },
  apply(ctx) {
    const settings = schema.safeParse(ctx.sandConfig.section('web') ?? {})
    if (!settings.success) ctx.report(new Error(`${ctx.sandConfig.path} [web]: ${z.prettifyError(settings.error)}; searching without an Exa key`))
    ctx.effect(() => ctx.tools.group({ name: group, label: 'Web', summary: 'search the web and read pages as markdown', load: 'always' }))
    ctx.effect(() => joinDisposers(...webTools(settings.data?.exa_api_key).map(tool => ctx.tools.register(tool))))
  },
})
