import { pathKey } from '@sand/git/contract'
import type { ShellRunner } from '@sand/shell/contract'
import { errorMessage } from '@sand/util'
import type { PlannedStep, WorktreeRecord } from '../records/schema'
import type { RecordStore } from '../records/store'
import { runCommand } from './command'
import { copyEntry } from './copy'
import type { StepOutcome } from './outcome'
import { createRuns } from './runs'
import { settle } from './state'
import { createWaiters } from './waiters'

export interface SetupDeps {
  store: RecordStore
  shell(): ShellRunner | undefined
  report(error: unknown): void
}

export type Setups = ReturnType<typeof createSetups>

export const createSetups = ({ store, shell, report }: SetupDeps) => {
  const runs = createRuns(report)
  const waiters = createWaiters()

  const changed = async (record: WorktreeRecord) => {
    const setup = record.setup
    if (!setup) return
    settle(setup)
    await store.save().catch(report)
    if (setup.done || setup.failed) waiters.wake(pathKey(record.path))
  }

  const perform = async (record: WorktreeRecord, step: PlannedStep, signal: AbortSignal): Promise<StepOutcome> => {
    if (step.copy !== undefined) return copyEntry(record.main, record.path, step.copy)
    if (step.run === undefined) return { state: 'ok' }
    return runCommand(shell(), record.path, step.run, signal)
  }

  const runStep = async (record: WorktreeRecord, step: PlannedStep, signal: AbortSignal) => {
    step.state = 'run'
    delete step.output
    await changed(record)
    const outcome = await perform(record, step, signal).catch((error): StepOutcome => ({ state: 'fail', output: errorMessage(error) }))
    step.state = outcome.state
    if (outcome.output) step.output = outcome.output
    else delete step.output
    await changed(record)
    return outcome.state
  }

  const runRest = async (record: WorktreeRecord, signal: AbortSignal) => {
    for (const step of record.setup?.steps ?? []) {
      if (step.state === 'ok' || step.state === 'skip') continue
      if (signal.aborted || step.state === 'fail') return
      if ((await runStep(record, step, signal)) === 'fail') return
    }
  }

  return {
    async start(record: WorktreeRecord) {
      await changed(record)
      runs.begin(pathKey(record.path), signal => runRest(record, signal))
    },
    async ready(cwd: string, signal: AbortSignal, waiting: () => void) {
      await store.ready()
      const record = store.containing(cwd)
      if (!record?.setup || record.setup.done || record.setup.failed) return
      waiting()
      await waiters.wait(pathKey(record.path), signal)
    },
    async forget(path: string) {
      await runs.stop(pathKey(path))
      waiters.wake(pathKey(path))
    },
    close() {
      runs.abortAll()
      waiters.wakeAll()
    },
  }
}
