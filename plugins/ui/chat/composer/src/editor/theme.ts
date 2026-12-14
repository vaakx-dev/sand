import { EditorView } from '@codemirror/view'
import { colorVar } from '@sand/ui/theme'

export const theme = EditorView.theme(
  {
    '&': { maxHeight: 'min(16rem, 40dvh)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'inherit', overflowY: 'auto' },
    '.cm-content': { padding: '0', caretColor: 'currentColor' },
    '.cm-line': { padding: '0' },
    '.cm-placeholder': { color: colorVar('neutral', 500), display: 'inline' },
  },
  { dark: true },
)
