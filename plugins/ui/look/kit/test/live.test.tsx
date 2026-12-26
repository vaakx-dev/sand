import { sig } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import { expect, test } from 'bun:test'
import { act, createRef } from 'react'
import { live } from '../src/live'

test('a live control renders once on mount and follows its signal', async () => {
  await using page = testPage()
  const count = sig(1)
  const renders: number[] = []
  function Control({ value }: { value: number }) {
    renders.push(value)
    return <button>{value}</button>
  }
  await page.render(live(() => <Control value={count.get()} />))
  expect(renders).toEqual([1])
  await act(async () => count.set(2))
  expect(page.host.textContent).toBe('2')
  expect(renders).toEqual([1, 2])
})

test('a control reflects a change made between render and subscription', async () => {
  await using page = testPage()
  const count = sig(1)
  const mount = (node: HTMLButtonElement | null) => {
    if (node) count.set(2)
  }
  await page.render(live(() => <button ref={mount}>{count.get()}</button>))
  expect(page.host.textContent).toBe('2')
  await act(async () => count.set(3))
  expect(page.host.textContent).toBe('3')
})

test('late-mounted dock controls pick up the measured composer height without making the jump overlay a theme fade', async () => {
  await using page = testPage()
  const { dockFade, jumpButton } = await import('../src/scroll/fade')
  const fade = createRef<HTMLDivElement>()
  await page.render(<div data-dock-height="126px" />)
  await page.render(<div data-dock-height="126px">{dockFade(fade)}{jumpButton(sig(true), () => {})}</div>)
  const jump = page.host.querySelector('button')!.parentElement!
  expect(fade.current?.style.getPropertyValue('--dock-h')).toBe('126px')
  expect(jump.style.getPropertyValue('--dock-h')).toBe('126px')
  expect([...page.host.querySelectorAll('[data-fade]')]).toEqual([fade.current!])
})
