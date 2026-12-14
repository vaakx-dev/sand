import type { Inline } from '../nodes'

const asNode = (part: Inline) => typeof part === 'string' ? document.createTextNode(part) : part

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, children: Inline[] = []) {
  const node = document.createElement(tag)
  if (className) node.className = className
  for (const child of children) node.appendChild(asNode(child))
  return node
}

export const block = (content: Node, key?: string) => {
  const box = element('div', 'prose-block', [content])
  if (key) box.setAttribute('data-code', key)
  return box
}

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
