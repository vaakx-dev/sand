import type { ScriptCall, ScriptHead, ScriptRun, ScriptStatus, ScriptUpdate } from './contract'

type Started = Pick<ScriptHead, 'id' | 'thread' | 'title' | 'code'>

const headOf = ({ calls: _, ...head }: ScriptRun): ScriptHead => head

const wireHeadOf = (run: ScriptRun): ScriptHead => ({ ...headOf(run), code: '' })

const wireRunOf = (run: ScriptRun): ScriptRun => ({ ...run, code: '' })

const createRuns = (updated: (update: ScriptUpdate) => void) => {
  const active = new Map<string, ScriptRun>()

  const start = (started: Started) => {
    const run: ScriptRun = { ...started, status: 'running', started: Date.now(), calls: [] }
    active.set(run.id, run)
    updated({ head: wireHeadOf(run) })

    const record = (call: ScriptCall) => {
      const index = run.calls.findIndex(known => known.call.id === call.call.id)
      run.calls = index < 0 ? [...run.calls, call] : run.calls.with(index, call)
      updated({ head: wireHeadOf(run), call })
    }

    const end = (status: ScriptStatus) => {
      Object.assign(run, { status, ended: Date.now() })
      active.delete(run.id)
      updated({ head: wireHeadOf(run) })
      return run
    }

    return { record, end }
  }

  const list = (thread: string) => [...active.values()].filter(run => run.thread === thread).map(wireRunOf)
  return { start, list }
}

type Runs = ReturnType<typeof createRuns>

export { createRuns, type Runs }
