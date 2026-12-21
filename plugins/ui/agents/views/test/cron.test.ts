import { expect, test } from 'bun:test'
import { cronText } from '../src/web/cron'

test('schedule previews use the scheduler grammar, including named weekdays and twelve-hour boundaries', () => {
  expect(cronText('0 4 * * *')).toBe('Daily at 4:00 AM')
  expect(cronText('0 9 * * mon-fri')).toBe('Weekdays at 9:00 AM')
  expect(cronText('5 0,12 * * 7')).toBe('Sunday at 12:05 AM, 12:05 PM')
  expect(cronText('*/15 * * * *')).toBe('Every 15 minutes')
  expect(cronText('0 4 1 * *')).toBe('Monthly on day 1 at 4:00 AM')
  expect(cronText('0 9 1 jan mon')).toBe('0 9 1 jan mon')
  expect(() => cronText('0 30 * * *')).toThrow()
})
