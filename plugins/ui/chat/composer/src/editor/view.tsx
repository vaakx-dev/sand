import type { ReactNode } from 'react'
import type { Kit } from '@sand/ui-kit/contract'
import { When, Watch } from '@sand/web-client/web/contract'
import { effect, listen, scoped, sig, untrack, useSignal, type Sig } from '@sand/reactive'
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
  hint: () => ReactNode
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

function Widgets({ editor }: { editor: Mounted }) {
  return useSignal(editor.portals)
}

export const createEditor = (parts: EditorParts) => {
  const mounted = sig<Mounted | undefined>(undefined)
  const made = () => untrack(() => mounted.get())
  const early = sig('')
  let focused = false
  let pendingFocus: (() => void) | undefined
  const focus = (editor: Mounted, request: () => void) => {
    if (editor.dom.isConnected) request()
    else pendingFocus = request
  }
  const attach = (editor: Mounted) => (node: HTMLDivElement | null) => {
    if (!node) return
    node.append(editor.dom)
    pendingFocus?.()
    pendingFocus = undefined
    return () => editor.dom.remove()
  }

  const mount = (module: Module) => {
    const existing = made()
    if (existing) return existing
    const editor = untrack(() => module.mountEditor(parts, parts.text.get()))
    const typed = untrack(() => early.get())
    mounted.set(editor)
    if (typed) editor.insert(typed)
    if (focused) focus(editor, editor.focusEnd)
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
    run(editor => focus(editor, editor.focus))
  }

  const standIn = (
    <div className="grid">
      <div
        className="whitespace-pre-wrap outline-none"
        style={STACKED}
        contentEditable="plaintext-only"
        role="textbox"
        aria-label="Message"
        aria-multiline="true"
        onFocus={wake}
        onBlur={() => (focused = false)}
        ref={node => (node ? listen(node, 'input', () => early.set(heldText(node))) : undefined)}
      />
      <When source={() => !early.get()}>
        {() => (
          <span className="pointer-events-none text-neutral-500" style={STACKED}>
            {parts.hint()}
          </span>
        )}
      </When>
    </div>
  )
  const node = (
    <div className="text-neutral-100 leading-relaxed">
      <Watch source={mounted}>
        {editor =>
          editor ? (
            <div className="contents" ref={attach(editor)}>
              <Widgets editor={editor} />
            </div>
          ) : (
            standIn
          )
        }
      </Watch>
    </div>
  )
  if (window.innerWidth >= 600) void loadEditor()
  scoped(() => made()?.destroy())

  effect(() => {
    const value = parts.text.get()
    const editor = made()
    if (editor) return editor.show(value)
    if (value) run(created => created.show(untrack(() => parts.text.get())))
  })

  return {
    node,
    focus: () => run(editor => focus(editor, editor.focus)),
    focusEnd: () => run(editor => focus(editor, editor.focusEnd)),
    replace: (value: string) => run(editor => editor.replace(value)),
    insert: (value: string) => run(editor => editor.insert(value)),
    insertWords: (value: string) => run(editor => editor.insertWords(value)),
    quote: (value: string) => run(editor => editor.quote(value)),
    reference: (link: string) => run(editor => editor.reference(link)),
  }
}
