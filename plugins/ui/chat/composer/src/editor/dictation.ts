import type { ChangeDesc, EditorState, TransactionSpec } from '@codemirror/state'

interface Editor {
  state: EditorState
  composing: boolean
  dispatch(spec: TransactionSpec): void
}

const touches = (char: string | undefined) => char && !/\s/.test(char)

function tokens(text: string) {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)].map(match => ({
    word: match[0].toLowerCase().replaceAll('’', "'"), at: match.index,
  }))
}

function remainder(preview: string, edited: string, text: string) {
  const before = tokens(preview)
  const after = tokens(text)
  const corrected = tokens(edited)
  let matched = 0
  while (matched < before.length && matched < after.length) {
    const word = after[matched]!.word
    if (word !== before[matched]!.word && (corrected.length !== before.length || word !== corrected[matched]!.word)) break
    matched++
  }
  if (matched < before.length) {
    const suffix = before.slice(-2)
    const at = after.findIndex((_, i) => i >= matched && suffix.length === 2 && suffix.every((token, j) => token.word === after[i + j]?.word))
    if (at >= 0) return { text: text.slice(after[at + suffix.length]?.at ?? text.length), uncertain: false }
  }
  return { text: text.slice(after[matched]?.at ?? text.length), uncertain: matched < before.length }
}

export const dictation = (view: Editor, current: () => boolean) => {
  let document = view.state.doc
  let { from, to } = view.state.selection.main
  let original = document.sliceString(from, to)
  let preview = ''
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

  const writable = () => current() && !view.composing && view.state.doc.eq(document)

  const change = (text: string, restore: boolean) => {
    if (conflict || !writable()) return false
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
    preview = restore ? '' : text
    return true
  }

  const target = {
    update: (text: string) => change(text, false),
    commit(text: string, replaceSuffix?: string): boolean | 'edited' {
      if (!writable()) return false
      let edited = false
      if (conflict) {
        const tail = remainder(preview, document.sliceString(from, to), text)
        conflict = false
        from = to = Math.max(from, to)
        text = tail.text
        edited = tail.uncertain
      } else if (replaceSuffix && from >= replaceSuffix.length && document.sliceString(from - replaceSuffix.length, from) === replaceSuffix) {
        from -= replaceSuffix.length
      }
      if (text && !change(text, false)) return false
      from = to
      original = ''
      preview = ''
      return edited ? 'edited' : true
    },
    cancel: () => {
      if (preview) change('', true)
    },
  }
  return { target, track }
}
