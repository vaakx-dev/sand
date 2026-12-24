import { isolateHistory } from '@codemirror/commands'
import type { ChangeDesc, EditorState, TransactionSpec } from '@codemirror/state'

interface Editor {
  state: EditorState
  composing: boolean
  contentDOM?: { blur(): void }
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
  const endComposition = () => {
    if (view.composing) view.contentDOM?.blur()
  }

  endComposition()

  let document = view.state.doc
  let { from, to } = view.state.selection.main
  let original = document.sliceString(from, to)
  let preview = ''
  let writing = false
  let conflict = false
  let continued = false
  let span: { from: number; to: number } | undefined

  const savedText = (draft: string) => {
    if (!preview || conflict || (!writing && document.toString() !== draft)) return draft
    const end = writing ? from + draft.length - document.length + (to - from) : to
    return draft.slice(0, from) + original + draft.slice(end)
  }

  const sync = () => {
    if (!current() || view.state.doc.eq(document)) return
    const nextDoc = view.state.doc
    const nextText = nextDoc.toString()
    if (preview && !conflict && savedText(document.toString()) === nextText) {
      to = from + original.length
      preview = ''
      continued = false
      document = nextDoc
      return
    }
    const before = document.sliceString(Math.max(0, from - 16), from)
    const after = document.sliceString(to, Math.min(document.length, to + 16))
    const anchored = (before.length > 0 || after.length > 0)
      && from <= nextDoc.length
      && to <= nextDoc.length
      && nextDoc.sliceString(from, to) === document.sliceString(from, to)
      && nextDoc.sliceString(Math.max(0, from - before.length), from) === before
      && nextDoc.sliceString(to, Math.min(nextDoc.length, to + after.length)) === after
    if (anchored) {
      document = nextDoc
      return
    }
    from = to = nextDoc.length
    original = ''
    preview = ''
    conflict = false
    continued = false
    document = nextDoc
  }

  const track = (changes: ChangeDesc) => {
    if (writing || !current()) return
    continued = false
    changes.iterChangedRanges((start, end) => {
      if (start < to && end > from) conflict = true
    })
    const collapsed = from === to
    from = changes.mapPos(from, 1)
    to = collapsed ? from : changes.mapPos(to, -1)
    document = view.state.doc
  }

  const writable = (allowComposing = false) => {
    if (!current()) return false
    sync()
    if (!allowComposing && view.composing) return false
    return view.state.doc.eq(document)
  }

  const change = (text: string, restore: boolean, allowComposing = false) => {
    if (conflict || !writable(allowComposing)) return false
    const prefix = touches(document.sliceString(Math.max(0, from - 1), from)) ? ' ' : ''
    const suffix = touches(document.sliceString(to, to + 1)) ? ' ' : ''
    const insert = restore ? original : `${prefix}${text}${suffix}`
    const cursor = view.state.selection.main
    const end = from + insert.length
    const follow = cursor.to === to && (cursor.empty || cursor.from === from)
    const prior = preview
    preview = restore ? '' : text
    writing = true
    try {
      view.dispatch({ changes: { from, to, insert }, ...(follow && { selection: { anchor: end }, scrollIntoView: true }), userEvent: continued ? 'input.type.compose' : 'input', annotations: isolateHistory.of('after') })
      continued = true
      span = { from: from + prefix.length, to: end - suffix.length }
    } catch (error) {
      preview = prior
      throw error
    } finally {
      writing = false
    }
    to = end
    document = view.state.doc
    return true
  }

  const target = {
    span: () => span,
    savedText,
    update: (text: string) => change(text, false),
    commit(text: string): boolean | 'edited' {
      if (!current()) return false
      endComposition()
      if (!writable(true)) return false
      let edited = false
      if (conflict) {
        const tail = remainder(preview, document.sliceString(from, to), text)
        conflict = false
        from = to = Math.max(from, to)
        text = tail.text
        edited = tail.uncertain
      }
      if (text && !change(text, false, true)) return false
      from = to
      original = ''
      preview = ''
      return edited ? 'edited' : true
    },
    cancel: () => {
      if (!current()) return
      endComposition()
      if (preview) change('', true, true)
    },
  }
  return { target, track, sync }
}
