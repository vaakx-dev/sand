import { createElement, Suspense, use, type ReactNode } from 'react'

function Deferred({ content }: { content: Promise<ReactNode> }) {
  return use(content)
}

export function deferredView(ctx: { report(error: unknown): void }, load: () => Promise<ReactNode>) {
  const content = load().catch(error => {
    ctx.report(error)
    return null
  })
  return createElement(Suspense, { fallback: null }, createElement(Deferred, { content }))
}
