import type { Context } from 'drydock'
import { owned } from './owned'
import { scoped } from './scope'

type Mountable = Node | readonly Mountable[] | null | undefined | boolean | string | number

function mountChild(parent: Node, child: Mountable, mounted: Node[]): void {
  if (child === null || child === undefined || typeof child === 'boolean') return
  if (Array.isArray(child)) {
    for (const item of child) mountChild(parent, item, mounted)
    return
  }
  if (typeof child === 'string' || typeof child === 'number') {
    const text = document.createTextNode(String(child))
    parent.appendChild(text)
    mounted.push(text)
    return
  }
  const node = child as Node
  if (node.nodeType === 11) {
    const children = Array.from(node.childNodes)
    parent.appendChild(node)
    mounted.push(...children)
    return
  }
  parent.appendChild(node)
  mounted.push(node)
}

export const floating = (ctx: Context, build: () => Mountable) =>
  owned(ctx, () => {
    const mounted: Node[] = []
    mountChild(document.body, build(), mounted)
    scoped(() => {
      for (const node of mounted) node.parentNode?.removeChild(node)
    })
  })
