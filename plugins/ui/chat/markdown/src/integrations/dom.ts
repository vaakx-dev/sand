import type { ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Inline } from '../nodes'

const asNode = (part: Inline) => typeof part === 'string' ? document.createTextNode(part) : part

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, children: Inline[] = []) {
  const node = document.createElement(tag)
  if (className) node.className = className
  for (const child of children) node.appendChild(asNode(child))
  return node
}

const tag = 'sand-prose-embed'

export function embed(content: ReactNode, proseKey: string | symbol) {
  if (!customElements.get(tag)) {
    customElements.define(tag, class extends HTMLElement {
      content?: ReactNode
      root?: Root

      connectedCallback() {
        this.root ??= createRoot(this)
        this.root.render(this.content)
      }

      disconnectedCallback() {
        queueMicrotask(() => {
          if (this.isConnected) return
          this.root?.unmount()
          this.root = undefined
        })
      }
    })
  }
  const node = Object.assign(document.createElement(tag), { content, proseKey })
  node.className = 'contents'
  return node
}

export const block = (content: ReactNode, key: string | symbol) => element('div', 'prose-block', [embed(content, key)])

export function codeLines() {
  const lines = document.createElement('span')
  const tail = document.createElement('span')
  return {
    lines,
    tail,
    append(parts: Inline[]) {
      for (const part of parts) lines.appendChild(asNode(part))
      lines.appendChild(document.createTextNode('\n'))
    },
    update(text: string) {
      tail.textContent = text
    },
  }
}
