import type { Kit } from '@sand/ui-kit/contract'
import { div, dynamicChild, effect, listen, scoped, show, sig, span, untrack, type Sig } from '@vaakx-dev/vrui'
import type { Completion } from '../complete/model'
import type { Records } from '../records'
import type { DrawChip } from './chips/widget'
import type { Mounted } from './codemirror'

export interface EditorKeys {
  keydown(event: KeyboardEvent): boolean
  keyup(event: KeyboardEvent): boolean
  paste(event: ClipboardEvent): boolean
  drop(event: DragEvent): boolean
}

export interface EditorParts {
  kit: Kit
  text: Sig<string>
  hint: () => HTMLElement
  keys: EditorKeys
  typed(): void
  completion: Completion
  records: Records
  chip: DrawChip
}

type Module = typeof import('./codemirror')

let loaded: Module | undefined
let loading: Promise<Module> | undefined

export const loadEditor = () =>
  (loading ??= import('./codemirror').then(module => {
    loaded = module
    return module
  }))

const BROWSER_END_BREAK = /\n$/

const heldText = (field: HTMLElement) => field.textContent.replace(BROWSER_END_BREAK, '')

const STACKED = { gridArea: '1 / 1' }

export const createEditor = (parts: EditorParts) => {
  const editorHint = parts.hint()
  const mounted = sig<Mounted | undefined>(undefined)
  const made = () => untrack(() => mounted.get())
  let focused = false

  const mount = (module: Module) => {
    const existing = made()
    if (existing) return existing
    const editor = untrack(() => module.mountEditor({ ...parts, hint: () => editorHint }, parts.text.get()))
    mounted.set(editor)
    if (focused) editor.focusEnd()
    return editor
  }

  const ready = () => made() ?? (loaded && mount(loaded))

  const run = (act: (editor: Mounted) => void) => {
    const editor = ready()
    if (editor) return act(editor)
    void loadEditor().then(module => act(mount(module)))
  }

  const wake = () => {
    focused = true
    run(editor => editor.focus())
  }

  const standInVersion = sig(0)
  let standInDirty = false

  const standIn = () =>
    div(
      { class: 'grid' },
      div({
        class: 'whitespace-pre-wrap outline-none',
        style: STACKED,
        contentEditable: 'plaintext-only',
        role: 'textbox',
        'aria-label': 'Message',
        'aria-multiline': 'true',
        onFocus: wake,
        onBlur: () => (focused = false),
        onKeyDown: (event: KeyboardEvent) => {
          if (parts.keys.keydown(event)) event.preventDefault()
        },
        onKeyUp: (event: KeyboardEvent) => {
          if (parts.keys.keyup(event)) event.preventDefault()
        },
        onPaste: (event: ClipboardEvent) => {
          if (parts.keys.paste(event)) event.preventDefault()
        },
        onDrop: (event: DragEvent) => {
          if (parts.keys.drop(event)) event.preventDefault()
        },
        onMount: (field: HTMLElement) =>
          listen(field, 'input', () => {
            const text = heldText(field)
            standInDirty = Boolean(text)
            parts.text.set(text)
          }),
      }),
      show(
        () => !parts.text.get(),
        () => span({ class: 'pointer-events-none text-neutral-500', style: STACKED }, parts.hint()),
      ),
    )
  const node = div(
    { class: 'text-neutral-100 leading-relaxed' },
    dynamicChild(
      () => mounted.get() ?? standInVersion.get(),
      shown => (typeof shown === 'number' ? standIn() : shown.dom),
    ),
  )
  scoped(() => made()?.destroy())

  effect(() => {
    const value = parts.text.get()
    const editor = made()
    if (editor) return editor.show(value)
    if (!value && standInDirty) {
      standInDirty = false
      standInVersion.update(version => version + 1)
    }
    if (value) run(created => created.show(untrack(() => parts.text.get())))
  })

  return {
    node,
    focus: () => run(editor => editor.focus()),
    focusEnd: () => run(editor => editor.focusEnd()),
    replace: (value: string) => run(editor => editor.replace(value)),
    insert: (value: string) => run(editor => editor.insert(value)),
    insertWords: (value: string) => run(editor => editor.insertWords(value)),
    quote: (value: string) => run(editor => editor.quote(value)),
    reference: (link: string) => run(editor => editor.reference(link)),
  }
}
