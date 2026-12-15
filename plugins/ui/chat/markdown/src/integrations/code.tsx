import type { Kit } from '@sand/ui-kit/contract'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Inline } from '../nodes'
import { element } from './dom'

const FEEDBACK_MS = 1500

function codeTemplate(kit: Kit) {
  const host = document.createElement('div')
  const root = createRoot(host)
  const source = kit.codeBlock({ copy: () => 'code', language: 'language', class: 'whitespace-pre' }, <span />)
  flushSync(() => root.render(<><div className="prose-block">{source}</div>{kit.icon('check', 'sm')}</>))
  const template = host.firstElementChild!
  const check = host.lastElementChild!
  root.unmount()
  const copies = new WeakMap<HTMLButtonElement, string>()
  const feedback = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>()

  const click = async (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null
    if (!button) return
    const text = copies.get(button)
    if (!text) return
    const copied = await kit.copyText(text)
    if (!button.isConnected) return
    clearTimeout(feedback.get(button))
    const glyph = template.querySelector('button')!.firstElementChild!
    button.replaceChildren((copied ? check : glyph).cloneNode(true), copied ? 'Copied' : 'Copy failed')
    feedback.set(button, setTimeout(() => button.replaceChildren(glyph.cloneNode(true), 'Copy'), FEEDBACK_MS))
  }

  const listen = () => {
    document.addEventListener('click', click)
    return () => document.removeEventListener('click', click)
  }

  const render = (language: string, text: string, parts: Inline[], proseKey: string | symbol) => {
    const node = Object.assign(template.cloneNode(true), { proseKey })
    if (!(node instanceof Element)) throw new Error('Invalid code template')
    node.querySelector('span')!.textContent = language
    node.querySelector('pre')!.replaceChildren(element('span', '', parts))
    const button = node.querySelector('button')!
    button.disabled = !text
    if (text) copies.set(button, text)
    return node
  }

  return { render, listen }
}

type CodeView = ReturnType<typeof codeTemplate>['render']
export { codeTemplate, type CodeView }
