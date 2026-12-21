import { sig } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import { expect, test } from 'bun:test'
import { act } from 'react'
import type { Theme } from '../src/contract'
import { cssPage } from '../src/web/settings/css'

test('a clean CSS editor tracks delayed saves and remote changes without overwriting a local edit', async () => {
  await using page = testPage()
  const saved = sig<Theme | null>(null)
  await page.render(cssPage({ saved: saved.map(value => value), set: async value => { saved.set(value) } }))
  const editor = page.host.querySelector('textarea')!
  const button = (label: string) => [...page.host.querySelectorAll('button')].find(node => node.textContent === label)!
  await act(async () => saved.set({ css: 'body { color: blue }' }))
  expect(editor.value).toBe('body { color: blue }')
  expect(button('Save').disabled).toBe(true)
  await act(async () => {
    editor.value = 'body { color: green }'
    editor.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await act(async () => saved.set({ css: 'body { color: red }' }))
  expect(editor.value).toBe('body { color: green }')
  await act(async () => button('Revert').click())
  expect(editor.value).toBe('body { color: red }')
  await act(async () => saved.set(null))
  expect(editor.value).toBe('')
})
