import type { ChangeDesc, EditorState, TransactionSpec } from '@codemirror/state'

interface Editor {
  state: EditorState
  composing: boolean
  dispatch(spec: TransactionSpec): void
}

const touches = (char: string | undefined) => char && !/\s/.test(char)

export const dictation = (view: Editor, current: () => boolean) => {
  let document = view.state.doc
  let { from, to } = view.state.selection.main
  const original = document.sliceString(from, to)
  let preview = false
  let writing = false
  let conflict = false

  const track = (changes: ChangeDesc) => {
    if (writing || !current()) return
    changes.iterChangedRanges((start, end) => {
      if (start < to && end > from) conflict = true
    })
    const collapsed = from === to
    from = changes.mapPos(from, 1)
    to = collapsed ? from : changes.mapPos(to, -1)
    document = view.state.doc
  }

  const change = (text: string, restore: boolean) => {
    if (conflict || !current() || view.composing || !view.state.doc.eq(document)) return false
    const prefix = touches(document.sliceString(Math.max(0, from - 1), from)) ? ' ' : ''
    const suffix = touches(document.sliceString(to, to + 1)) ? ' ' : ''
    const insert = restore ? original : `${prefix}${text}${suffix}`
    const cursor = view.state.selection.main
    const end = from + insert.length
    const follow = cursor.to === to && (cursor.empty || cursor.from === from)
    writing = true
    try {
      view.dispatch({ changes: { from, to, insert }, ...(follow && { selection: { anchor: end }, scrollIntoView: true }), userEvent: 'input' })
    } finally {
      writing = false
    }
    to = end
    document = view.state.doc
    preview = !restore
    return true
  }

  const target = {
    update: (text: string) => change(text, false),
    cancel: () => {
      if (preview) change('', true)
    },
  }
  return { target, track }
}
