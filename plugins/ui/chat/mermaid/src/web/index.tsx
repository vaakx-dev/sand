import { fileViewer, formatAddons } from '@sand/file-viewer/contract'
import { markdownCode } from '@sand/markdown/contract'
import { shell, type SheetSpec } from '@sand/ui-shell/contract'
import { kit } from '@sand/ui-kit/contract'
import { theme } from '@sand/ui-theme/contract'
import { slot } from '@sand/web-client/web/contract'
import { definePlugin } from 'drydock'
import { Diagrams } from './diagrams'
import { diagramView } from './view'

export default definePlugin({
  name: 'mermaid',
  description: 'Draws mermaid code blocks in replies and .mmd files in the file viewer as diagrams, in the page theme',
  inject: { kit, code: markdownCode },
  apply(ctx) {
    const diagrams = new Diagrams()
    const parts = { kit: ctx.kit, diagrams, fullScreen: (sheet: SheetSpec) => void ctx.get(shell)?.sheet(sheet) }
    ctx.watch(theme, found => diagrams.paint(found))
    ctx.effect(() => ctx.code.language({ language: 'mermaid', render: source => diagramView(parts, source, 'Diagram') }))
    ctx.watch(fileViewer, viewer =>
      viewer?.format({
        id: 'mermaid',
        extensions: formatAddons.mermaid.extensions,
        render: async file => <div className="p-4">{slot(diagramView(parts, await file.content(), file.name))}</div>,
      }),
    )
  },
})
