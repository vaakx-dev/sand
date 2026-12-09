import type { Job } from '@sand/jobs/contract'
import { expect, test } from 'bun:test'
import { sleepPollingError, sleepSeconds } from '../src/sleep'

const runningJob = (id: string, label: string): Job => ({
  id,
  label,
  command: label,
  cwd: process.cwd(),
  parent: 'thread-1',
  status: 'running',
  started: Date.now(),
  cancel: () => {},
})

test('parses sleep, Start-Sleep, Windows timeout /t, and chained sleeps while ignoring POSIX timeout and quoted strings', () => {
  expect(sleepSeconds('sleep 10')).toBe(10)
  expect(sleepSeconds('sleep 10s')).toBe(10)
  expect(sleepSeconds('sleep 1m')).toBe(60)
  expect(sleepSeconds('sleep 9')).toBe(9)
  expect(sleepSeconds('sleep 5; sleep 5')).toBe(10)
  expect(sleepSeconds('sleep 118; sleep 118')).toBe(236)
  expect(sleepSeconds('sleep 6 && echo check && sleep 6')).toBe(12)
  expect(sleepSeconds('Start-Sleep -Seconds 15')).toBe(15)
  expect(sleepSeconds('start-sleep -s 10')).toBe(10)
  expect(sleepSeconds('Start-Sleep -Seconds:12')).toBe(12)
  expect(sleepSeconds('Start-Sleep -Milliseconds 15000')).toBe(15)
  expect(sleepSeconds('Start-Sleep -Milliseconds 500')).toBe(0.5)
  expect(sleepSeconds('Start-Sleep 10')).toBe(10)
  expect(sleepSeconds('timeout /t 15 /nobreak')).toBe(15)
  expect(sleepSeconds('timeout /nobreak /t:10')).toBe(10)
  expect(sleepSeconds('timeout /t 5')).toBe(5)
  expect(sleepSeconds('timeout 30 bun test')).toBe(0)
  expect(sleepSeconds('timeout -k 5 60s node app.js')).toBe(0)
  expect(sleepSeconds('echo "sleep 60"')).toBe(0)
  expect(sleepSeconds("git commit -m 'Start-Sleep -Seconds 30'")).toBe(0)
})

test('rejects long sleeps when background jobs are running and lists job ids and labels', () => {
  const jobs = [runningJob('job-1', 'bun run dev'), runningJob('job-2', 'bun test')]

  const single = sleepPollingError('sleep 30', jobs)
  expect(single).toContain('job(action: "wait", id: "job-1")')
  expect(single).toContain('job-1 (bun run dev)')
  expect(single).toContain('job-2 (bun test)')

  expect(sleepPollingError('sleep 118; sleep 118', jobs)).toBeDefined()
  expect(sleepPollingError('Start-Sleep -Seconds 15', jobs)).toBeDefined()
  expect(sleepPollingError('timeout /t 10 /nobreak', jobs)).toBeDefined()

  expect(sleepPollingError('sleep 5', jobs)).toBeUndefined()
  expect(sleepPollingError('timeout 30 bun test', jobs)).toBeUndefined()
  expect(sleepPollingError('sleep 60', [])).toBeUndefined()
})
