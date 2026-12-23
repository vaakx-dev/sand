import type { ReactNode } from 'react'
import type { Kit } from '@sand/ui-kit/contract'
import { When, Watch } from '@sand/web-client/web/contract'
import { effect, scoped, sig, untrack, useSignal, type Sig } from '@sand/reactive'
import type { Completion } from '../complete/model'
import type { Records } from '../records'
import type { DrawChip } from './chips/widget'
import type { Mounted } from './codemirror'
import { earlyInput } from './early'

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

const STACKED = { gridArea: '1 / 1' }

function Widgets({ editor }: { editor: Mounted }) {
  return useSignal(editor.portals)
}

export const createEditor = (parts: EditorParts) => {
  const mounted = sig<Mounted | undefined>(undefined)
  const made = () => untrack(() => mounted.get())
  const early = earlyInput(parts.text, parts.typed, () => void ready())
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
    mounted.set(editor)
    if (focused) focus(editor, editor.focusEnd)
    return editor
  }

  const ready = async () => {
    const module = await loadEditor()
    while (early.composing) await early.composing
    return mount(module)
  }

  const run = (act: (editor: Mounted) => void) => {
    const editor = made() ?? (!early.composing && loaded && mount(loaded))
    if (editor) return act(editor)
    void ready().then(act)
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
        ref={early.bind}
      />
      <When source={() => !parts.text.get()}>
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
    mounted.get()?.show(parts.text.get())
  })

  return {
    node,
    focus: () => run(editor => focus(editor, editor.focus)),
    focusEnd: () => run(editor => focus(editor, editor.focusEnd)),
    replace: (value: string) => run(editor => editor.replace(value)),
    insert: (value: string) => run(editor => editor.insert(value)),
    beginDictation: async (conversation: () => string | undefined) => {
      const origin = conversation()
      early.commit()
      const before = parts.text.get()
      const editor = made() ?? mount(await loadEditor())
      if (conversation() !== origin || parts.text.get() !== before) throw new Error('The draft changed before recording started.')
      return editor.beginDictation(() => conversation() === origin)
    },
    quote: (value: string) => run(editor => editor.quote(value)),
    reference: (link: string) => run(editor => editor.reference(link)),
  }
}
