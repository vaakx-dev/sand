import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, test } from 'bun:test'
import { backgroundJobs, helloJobs, jobEndWire, type JobSpec, type WireJob } from '../src/contract'

let sand: Sand | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
})

const specFor = (
  parent: Sand['sessions'] extends { thread(...args: never[]): infer S } ? S : never,
  label: string,
  work: JobSpec['work'],
): JobSpec => ({
  parent,
  label,
  command: `echo ${label}`,
  cwd: parent.cwd,
  work,
  outlives: () => false,
  read: () => '',
  output: () => '',
})

test('helloJobs keeps running jobs plus at most 10 recent finished jobs, and jobEndWire omits large output', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['agent/jobs'] })
  const thread = sand.chat('fake/m')
  const jobs = sand.app.get(backgroundJobs)!

  const endedPayloads: [WireJob, string][] = []
  sand.hear(jobEndWire, payload => endedPayloads.push(payload))

  const bigOutput = 'x'.repeat(250_000)
  for (let index = 0; index < 14; index++) {
    jobs.start(specFor(thread, `done-${index}`, async () => bigOutput))
    await Bun.sleep(5)
  }

  let releaseRunning: () => void = () => {}
  const running = jobs.start(
    specFor(
      thread,
      'still-running',
      () =>
        new Promise<string>(resolve => {
          releaseRunning = () => resolve('finished')
        }),
    ),
  )

  await Bun.sleep(30)

  expect(endedPayloads).toHaveLength(14)
  for (const [job, output] of endedPayloads) {
    expect(job.status).toBe('done')
    expect(output).toBe('')
  }

  const listed = sand.hello(helloJobs) ?? []
  const runningListed = listed.filter(job => job.status === 'running')
  const finishedListed = listed.filter(job => job.status !== 'running')

  expect(runningListed.map(job => job.id)).toEqual([running.id])
  expect(finishedListed).toHaveLength(10)

  releaseRunning()
  await Bun.sleep(20)
})
