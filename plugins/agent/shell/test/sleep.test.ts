import type { Job } from '@sand/jobs/contract'
import { expect, test } from 'bun:test'
import { polling, sleepPollingError, sleepSeconds } from '../src/sleep'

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
  expect(single).toContain('job_wait(id: "job-1")')
  expect(single).toContain('job-1 (bun run dev)')
  expect(single).toContain('job-2 (bun test)')

  expect(sleepPollingError('sleep 118; sleep 118', jobs)).toBeDefined()
  expect(sleepPollingError('Start-Sleep -Seconds 15', jobs)).toBeDefined()
  expect(sleepPollingError('timeout /t 10 /nobreak', jobs)).toBeDefined()

  expect(sleepPollingError('sleep 5', jobs)).toBeUndefined()
  expect(sleepPollingError('timeout 30 bun test', jobs)).toBeUndefined()
  expect(sleepPollingError('sleep 60', [])).toBeUndefined()
})

test.each([
  'for i in 1 2 3 4; do gh run view 123; sleep 30; done',
  'while true; do gh pr checks 123; sleep 1; done',
  'until gh pr checks 123; do echo pending; done',
  'for i in {1..4}; do gh run view 123; sleep 1; done',
  'gh workflow run verify.yml; sleep 30',
  'while ($true) { gh.exe run list; Start-Sleep -Milliseconds 500 }',
  'gh run watch 12345',
  'gh -R o/r run watch 12345',
  'while ! gh api repos/{owner}/{repo}/actions/runs/123; do sleep 2; done',
  'gh pr checks 123 --watch',
  'gh pr checks 123 -w',
  'Start-Sleep 30; gh run view 123',
  '$s = gh run view 123; Start-Sleep 15',
  'for ($i=0; $i -lt 5; $i++) { $s = gh run view 123; Start-Sleep 2 }',
  '$out = gh run watch 123',
  '$script:out=gh pr checks 123 -w',
  'gh --repo=o/r run watch 123',
  'gh -R=o/r pr checks 123 --watch',
  '1..5 | ForEach-Object { gh run view 123; Start-Sleep 2 }',
  'do { gh run view 123; Start-Sleep 2 } while ($true)',
  'gh run list && timeout /T 10 /nobreak',
  'gh api repos/o/r/actions/runs/123; sleep 10',
  'sleep 10; gh api "repos/{owner}/{repo}/commits/main/check-runs?per_page=50"',
  "sleep 10; gh api -X GET 'repos/o/r/commits/main/status'",
  'gh api repos/o/r/statuses/main; sleep 10',
])('redirects CI waits to pr_checks without a background job: %s', command => {
  expect(sleepPollingError(command, [])).toContain('pr_checks')
})

test('only suggests pr_checks for commands that reference CI', () => {
  expect(polling('git push origin main').referencesCI).toBe(true)
  expect(polling('$s = gh api repos/o/r/actions/runs/123').referencesCI).toBe(true)
  expect(polling('gh api repos/o/r/issues; sleep 1').referencesCI).toBe(false)
  expect(polling('echo "gh run list"; Start-Sleep 1').referencesCI).toBe(false)
})

test.each([
  'gh run view 123 --json status',
  'gh run view 123 --log-failed',
  'gh pr checks 123',
  'gh pr view 123',
  'gh run list',
  'gh workflow run verify.yml',
  'sleep 5',
  'sleep 9; gh run list',
  'sleep 10; gh api repos/o/r/issues',
  'for i in 1 2; do echo hello; done; gh run view 123',
  'echo "gh run watch 123"',
  'gh pr checks 123 | grep -w pending',
  `gh pr checks 123 --json name --jq '.[] | select(.name == "--watch")'`,
  'gh pr checks 123 # --watch',
  'gh pr checks 123 --watch=false',
  '$s = gh run view 123 --json status',
  '$s = "gh run watch 123"; Start-Sleep 15',
  'do { Write-Output ready } while ($false); gh run list',
  'gh run view 123; echo "sleep 30"',
  'while true; do echo ready; sleep 15; done',
])('allows inspections, triggers and unrelated commands: %s', command => {
  expect(sleepPollingError(command, [])).toBeUndefined()
})
