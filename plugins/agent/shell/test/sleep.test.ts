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
  expect(sleepPollingError('sleep 60', [])).toContain('schedule_add_routine')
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
  'python3 -c "import time; delay = 2; time.sleep(delay)"',
  'bun -e "const delay = 2_000; await Bun.sleep(delay)"',
  'do { Write-Output ready } while ($false); gh run list',
  'gh run view 123; echo "sleep 30"',
  'server & sleep 2 && curl localhost:8080',
  'sleep 2 && curl localhost:8080',
  'bun test',
  'python3 server.py -c "time.sleep(300)"',
  'node app.js -e "setTimeout(done, 300000)"',
  'bun run server.ts',
  'python -c "import time; time.sleep(2); print(time.time())"',
  `python -c "import time; print('time.sleep(300)')"`,
  'node -e "setTimeout(() => console.log(300000), 500)"',
  `node -e "const server = require('http').createServer(); server.listen(8080); setTimeout(() => server.close(), 60000)"`,
  `bun -e "await Bun.sleep(2000); await fetch('http://localhost:8080')"`,
  'echo "[Threading.Thread]::Sleep(300000)"',
])('allows inspections, triggers and unrelated commands: %s', command => {
  expect(sleepPollingError(command, [])).toBeUndefined()
})

test.each([
  '$s = "gh run watch 123"; Start-Sleep 15',
  'sleep 300',
  'sleep 5; sleep 5',
  'Start-Sleep -Seconds 300',
  'timeout /t 600',
  '[Threading.Thread]::Sleep(300000)',
  '[System.Threading.Thread]::Sleep(10000)',
  'while true; do echo ready; sleep 15; done',
  'until curl localhost:8080; do sleep 1; done',
  'while ($true) { Start-Sleep -Milliseconds 250 }',
  'python -c "import time; time.sleep(60)"',
  'python3 -c "from time import sleep; sleep(10)"',
  'bun -e "await Bun.sleep(600000)"',
  'node -e "setTimeout(() => console.log(1), 300000)"',
  'node --eval="setInterval(() => {}, 300000)"',
  'node -e "setTimeout(() => process.exit(0), 300000)"',
  'node --eval "setTimeout(() => {}, target - Date.now())"',
  'node -e "new Promise(resolve => setTimeout(resolve, 60 * 1000))"',
  'bun -e "await Bun.sleep(new Date(Date.now() + 60000))"',
])('redirects standalone timers and polling to scheduled work: %s', command => {
  expect(sleepPollingError(command, [])).toContain('schedule_add_routine')
})
