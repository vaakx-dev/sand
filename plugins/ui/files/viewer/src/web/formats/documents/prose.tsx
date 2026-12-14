import { createElement, type CSSProperties, type ReactNode } from 'react'

const LOOKS: Record<string, CSSProperties> = {
  p: { margin: '0 0 12px' },
  h1: { margin: '20px 0 12px', fontSize: 20, fontWeight: 600 },
  h2: { margin: '20px 0 8px', fontSize: 18, fontWeight: 600 },
  h3: { margin: '16px 0 8px', fontSize: 16, fontWeight: 600 },
  h4: { margin: '12px 0 8px', fontWeight: 600 },
  h5: { margin: '12px 0 4px', fontWeight: 600 },
  h6: { margin: '12px 0 4px', fontWeight: 500 },
  ul: { margin: '0 0 12px', paddingLeft: 24 },
  ol: { margin: '0 0 12px', paddingLeft: 24 },
  li: { marginBottom: 4 },
  dl: { margin: '0 0 12px' },
  dt: { fontWeight: 600 },
  dd: { marginBottom: 8, paddingLeft: 16 },
  blockquote: { margin: '0 0 12px', borderLeft: '2px solid currentColor', paddingLeft: 12, opacity: 0.75 },
  pre: { margin: '0 0 12px', overflowX: 'auto', borderRadius: 6, backgroundColor: 'rgba(128,128,128,0.12)', padding: 12, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 12, whiteSpace: 'pre' },
  code: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 12 },
  figure: { margin: '0 0 12px' },
  figcaption: { fontSize: 12, opacity: 0.65 },
  caption: { marginBottom: 4, fontSize: 12, opacity: 0.65 },
  thead: {},
  tbody: {},
  tr: {},
  th: { border: '1px solid rgba(128,128,128,0.28)', padding: '4px 8px', textAlign: 'left', verticalAlign: 'top', fontWeight: 600 },
  td: { border: '1px solid rgba(128,128,128,0.28)', padding: '4px 8px', textAlign: 'left', verticalAlign: 'top' },
  hr: { margin: '16px 0', border: 'none', borderTop: '1px solid rgba(128,128,128,0.28)' },
  br: {},
  strong: {},
  b: {},
  em: {},
  i: {},
  u: {},
  s: {},
  sub: {},
  sup: {},
  small: { fontSize: 12 },
  div: {},
  span: {},
}

type Tag = keyof typeof LOOKS

const MAX_SPAN = 1_000
let keySeq = 0
const nextKey = () => `p-${++keySeq}`

const isTag = (name: string): name is Tag => Object.hasOwn(LOOKS, name)

const spanOf = (value: string | null) => {
  const count = Number(value)
  return Number.isInteger(count) && count > 1 ? Math.min(count, MAX_SPAN) : undefined
}

const element = (tag: Tag, children: ReactNode[]) =>
  tag === 'br' || tag === 'hr'
    ? createElement(tag, { key: nextKey(), style: LOOKS[tag] })
    : createElement(tag, { key: nextKey(), style: LOOKS[tag] }, ...children)

const cell = (tag: 'td' | 'th', spans: { columns: string | null; rows: string | null }, children: ReactNode[]) =>
  createElement(tag, { key: nextKey(), style: LOOKS[tag], colSpan: spanOf(spans.columns) ?? 1, rowSpan: spanOf(spans.rows) ?? 1 }, ...children)

const table = (children: ReactNode[]) => (
  <div key={nextKey()} style={{ marginBottom: 12, maxWidth: '100%', overflowX: 'auto' }}>
    <table style={{ borderCollapse: 'collapse', fontSize: 12 }}>{children}</table>
  </div>
)

const picture = (src: string, alt: string) => <img key={nextKey()} src={src} alt={alt} style={{ display: 'inline-block', maxWidth: '100%', borderRadius: 6 }} />

const unshownPicture = (note: string) => (
  <span key={nextKey()} style={{ fontSize: 12, opacity: 0.65 }}>
    [{note}]
  </span>
)

const webLink = (href: string, children: ReactNode[]) =>
  /^(https?:|mailto:)/i.test(href) ? (
    <a key={nextKey()} href={href} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline', color: 'inherit' }}>
      {children}
    </a>
  ) : (
    <span key={nextKey()}>{children}</span>
  )

const spaces = (text: string) => (
  <span key={nextKey()} style={{ whiteSpace: 'pre' }}>
    {text}
  </span>
)

export { cell, element, isTag, nextKey, picture, spaces, table, unshownPicture, webLink }
