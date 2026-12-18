import { expect, test } from 'bun:test'
import { effect, sig } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import { act } from 'react'
import { Watch } from '../src/web/integrations/react'

test('a watched value owns one effect while inline children render fresh props', async () => {
  await using page = testPage()
  const source = sig(1)
  const events: string[] = []
  function Parent({ label }: { label: string }) {
    return <Watch source={source}>{value => {
      effect(() => {
        events.push('start ' + value)
        return () => void events.push('stop ' + value)
      })
      return <span>{label}:{value}</span>
    }}</Watch>
  }
  await page.render(<Parent label="first" />)
  await page.render(<Parent label="second" />)
  expect(page.host.textContent).toBe('second:1')
  expect(events).toEqual(['start 1'])
  await act(async () => source.set(2))
  expect(page.host.textContent).toBe('second:2')
  await page.render(null)
  expect(events).toEqual(['start 1', 'stop 1', 'start 2', 'stop 2'])
})
