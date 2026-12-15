import { expect, test } from 'bun:test'
import { stageRoot } from '@sand/web/contract'
import { createApp } from 'drydock'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { place } from '../src/contract'

test('without the shell, notices share one stage and release it after the last removal', async () => {
  const ctx = createApp()
  let content: ReactNode
  let mounts = 0
  ctx.provide(stageRoot, {
    mount(node) {
      mounts++
      content = node
      return () => {
        content = null
      }
    },
  })
  const dismiss = place(ctx, 'overlay', <span>Saved</span>, 1)
  const hide = place(ctx, 'top', () => <strong>Offline</strong>, -1)
  expect(mounts).toBe(1)
  expect(renderToStaticMarkup(content)).toMatch(/Offline.*Saved/)
  await hide()
  expect(renderToStaticMarkup(content)).toContain('Saved')
  await dismiss()
  expect(content).toBeNull()
})
