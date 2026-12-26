import { sig } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import { expect, test } from 'bun:test'
import { act } from 'react'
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
