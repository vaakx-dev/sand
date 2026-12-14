import { createElement, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import type { OpenFile } from '../../../../contract'

const SAFE_LINK = /^(?:https?:|mailto:)/i
let keySeq = 0
const nextKey = () => `w-${++keySeq}`

const anchorOf = (element: Element) => element.getAttribute('id') ?? undefined
const spanOf = (element: Element, name: string) => Number(element.getAttribute(name) ?? 1) || 1

const jump = (event: ReactMouseEvent<HTMLAnchorElement>, target: string) => {
  event.preventDefault()
  const link = event.currentTarget
  link.closest('[data-word]')?.querySelector(`[data-anchor="${CSS.escape(target)}"]`)?.scrollIntoView({ block: 'start' })
}

const linkNode = (element: Element, label: ReactNode[], file: OpenFile): ReactNode => {
  const href = element.getAttribute('href')
  const anchor = anchorOf(element)
  if (href === null) return <span key={nextKey()} data-anchor={anchor}>{label}</span>
  if (href.startsWith('#')) {
    return (
      <a key={nextKey()} data-anchor={anchor} href={href} onClick={event => jump(event, href.slice(1))} style={{ color: 'inherit', textDecoration: 'underline' }}>
        {label}
      </a>
    )
  }
  if (SAFE_LINK.test(href)) {
    return (
      <a
        key={nextKey()}
        data-anchor={anchor}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        style={{ color: 'inherit', textDecoration: 'underline' }}
      >
        {label}
      </a>
    )
  }
  const textLabel = element.textContent ?? href
  const linked = file.link(href, [textLabel])
  if (linked instanceof HTMLElement) {
    return (
      <button
        key={nextKey()}
        type="button"
        onClick={() => linked.click()}
        style={{ display: 'inline', border: 'none', background: 'transparent', padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
      >
        {label}
      </button>
    )
  }
  return <span key={nextKey()}>{label}</span>
}

const imageNode = (element: Element): ReactNode => {
  const src = element.getAttribute('src') ?? ''
  const alt = element.getAttribute('alt') ?? ''
  if (!src.startsWith('data:image/')) {
    return (
      <span key={nextKey()} style={{ fontSize: 12, opacity: 0.6 }}>
        {alt ? `[Image: ${alt}]` : '[Image not shown]'}
      </span>
    )
  }
  return <img key={nextKey()} src={src} alt={alt} style={{ margin: '8px 0', display: 'inline-block', height: 'auto', maxWidth: '100%', borderRadius: 4 }} />
}

const cellNode = (element: Element, content: ReactNode[]): ReactNode =>
  createElement(
    element.localName === 'th' ? 'th' : 'td',
    {
      key: nextKey(),
      colSpan: spanOf(element, 'colspan'),
      rowSpan: spanOf(element, 'rowspan'),
      style: { border: '1px solid rgba(128,128,128,0.28)', padding: '4px 8px', textAlign: 'left', verticalAlign: 'top' },
    },
    ...content,
  )

const rowsOf = (element: Element, file: OpenFile): ReactNode[] =>
  [...element.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr')].map(row => (
    <tr key={nextKey()}>{[...row.children].map(found => cellNode(found, inlineNodes(found, file)))}</tr>
  ))

const nodeOf = (node: ChildNode, file: OpenFile): ReactNode | ReactNode[] => {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (!(node instanceof Element)) return []
  const content = () => inlineNodes(node, file)
  const anchor = anchorOf(node)
  switch (node.localName) {
    case 'h1':
      return <h1 key={nextKey()} data-anchor={anchor} style={{ margin: '24px 0 12px', fontSize: 24, lineHeight: 1.25, fontWeight: 600 }}>{content()}</h1>
    case 'h2':
      return <h2 key={nextKey()} data-anchor={anchor} style={{ margin: '20px 0 8px', fontSize: 20, lineHeight: 1.3, fontWeight: 600 }}>{content()}</h2>
    case 'h3':
      return <h3 key={nextKey()} data-anchor={anchor} style={{ margin: '16px 0 6px', fontSize: 18, lineHeight: 1.3, fontWeight: 600 }}>{content()}</h3>
    case 'h4':
    case 'h5':
    case 'h6':
      return <h4 key={nextKey()} data-anchor={anchor} style={{ margin: '14px 0 4px', fontSize: 16, fontWeight: 600 }}>{content()}</h4>
    case 'p':
      return <p key={nextKey()} data-anchor={anchor} style={{ margin: '0 0 12px' }}>{content()}</p>
    case 'ul':
      return <ul key={nextKey()} style={{ margin: '0 0 12px', paddingLeft: 24 }}>{content()}</ul>
    case 'ol':
      return <ol key={nextKey()} style={{ margin: '0 0 12px', paddingLeft: 24 }}>{content()}</ol>
    case 'li':
      return <li key={nextKey()} data-anchor={anchor} style={{ marginBottom: 4 }}>{content()}</li>
    case 'table':
      return (
        <div key={nextKey()} style={{ marginBottom: 16, overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse' }}>
            <tbody>{rowsOf(node, file)}</tbody>
          </table>
        </div>
      )
    case 'strong':
      return <strong key={nextKey()} style={{ fontWeight: 600 }}>{content()}</strong>
    case 'em':
      return <em key={nextKey()}>{content()}</em>
    case 'u':
    case 's':
    case 'sup':
    case 'sub':
      return createElement(node.localName, { key: nextKey() }, ...content())
    case 'a':
      return linkNode(node, content(), file)
    case 'br':
      return <br key={nextKey()} />
    case 'img':
      return imageNode(node)
    default:
      return content()
  }
}

const inlineNodes = (parent: Element, file: OpenFile): ReactNode[] => [...parent.childNodes].flatMap(node => nodeOf(node, file))

const nodesOf = (html: string, file: OpenFile) => inlineNodes(new DOMParser().parseFromString(html, 'text/html').body, file)

export { nodesOf }
